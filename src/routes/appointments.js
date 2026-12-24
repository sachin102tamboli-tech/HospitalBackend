import { Router } from 'express';
import { Appointment } from '../models/appointment.js';
import { Doctor } from '../models/doctor.js';
import { Patient } from '../models/patient.js';
import { DoctorSchedule } from '../models/doctor-schedule.js';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { validate } from '../middleware/validate.js';
import { appointmentRescheduleSchema, appointmentSchema, appointmentStatusSchema } from '../validation/schemas.js';
import { asyncHandler } from '../utils/async-handler.js';
import { getPagination } from '../utils/pagination.js';
import { HttpError } from '../utils/http-error.js';
import { canTransitionAppointmentStatus, isAppointmentReservationActive } from '../services/appointment-workflow.js';
import { recordAudit } from '../services/audit.js';
import { assertObjectId, localDateTime } from '../utils/domain.js';
import { runTransaction } from '../utils/transactions.js';

const router = Router();
router.use(authenticate);

const activeStatuses = ['booked', 'confirmed', 'checked_in', 'in_consultation'];

async function createReservationKey(doctorId, startsAt, session) {
  if (startsAt.getUTCSeconds() !== 0 || startsAt.getUTCMilliseconds() !== 0) {
    throw new HttpError(400, 'Appointment time must be on a whole-minute boundary');
  }
  let schedulesQuery = DoctorSchedule.find({ doctorId });
  if (session) schedulesQuery = schedulesQuery.session(session);
  const schedules = await schedulesQuery;
  if (!schedules.length) {
    throw new HttpError(409, 'No working schedule is configured for this doctor');
  }
  const matchingSchedule = schedules.find((schedule) => {
    const local = localDateTime(startsAt, schedule.timeZone);
    const localDate = new Date(`${local.date}T00:00:00.000Z`);
    const scheduleDay = localDate.getUTCDay();
    const effectiveFrom = schedule.effectiveFrom.toISOString().slice(0, 10);
    const effectiveTo = schedule.effectiveTo?.toISOString().slice(0, 10);
    if (scheduleDay !== schedule.dayOfWeek || local.date < effectiveFrom || (effectiveTo && local.date > effectiveTo)) {
      return false;
    }
    if (schedule.unavailableDates.some((item) => item.toISOString().slice(0, 10) === local.date)) {
      return false;
    }
    if (local.time < schedule.startTime || local.time >= schedule.endTime) return false;
    const [startHour, startMinute] = schedule.startTime.split(':').map(Number);
    const [localHour, localMinute] = local.time.split(':').map(Number);
    const offset = localHour * 60 + localMinute - (startHour * 60 + startMinute);
    return offset >= 0 && offset % schedule.slotDurationMinutes === 0;
  });
  if (!matchingSchedule) {
    throw new HttpError(409, 'The requested time is outside the doctor schedule or does not align with an appointment slot');
  }

  let reservationsQuery = Appointment.find({
    doctorId,
    startsAt,
    status: { $in: activeStatuses }
  }).select('reservationKey');
  if (session) reservationsQuery = reservationsQuery.session(session);
  const reservations = await reservationsQuery;
  const capacity = matchingSchedule.capacity;
  const usedSeats = new Set(reservations.map((appointment) => {
    const seat = appointment.reservationKey?.match(/:(\d+)$/);
    return seat ? Number(seat[1]) : 0;
  }));
  let seat = 0;
  while (seat < capacity && usedSeats.has(seat)) seat += 1;
  if (seat >= capacity) throw new HttpError(409, 'The doctor has no remaining capacity at this time');
  return `${doctorId}:${startsAt.toISOString()}:${seat}`;
}

router.get(
  '/',
  authorize('admin', 'doctor', 'receptionist'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = getPagination(req.query);
    const filter = {};
    if (req.query.status) {
      filter.status = req.query.status;
    }
    if (req.query.patientId) {
      assertObjectId(req.query.patientId, 'Patient ID');
      filter.patientId = req.query.patientId;
    }
    if (req.query.doctorId) {
      assertObjectId(req.query.doctorId, 'Doctor ID');
      filter.doctorId = req.query.doctorId;
    }
    if (req.user.roles.includes('doctor') && !req.user.roles.includes('admin')) {
      const doctor = await Doctor.findOne({ userId: req.user.id });
      if (!doctor) throw new HttpError(403, 'No doctor profile is linked to this account');
      filter.doctorId = doctor.id;
    }
    const [appointments, total] = await Promise.all([
      Appointment.find(filter)
        .populate('patientId', 'patientNumber name mobile')
        .populate({ path: 'doctorId', populate: { path: 'userId', select: 'name email' } })
        .sort({ startsAt: 1 })
        .skip(skip)
        .limit(limit),
      Appointment.countDocuments(filter)
    ]);
    res.json({ data: appointments, page, limit, total });
  })
);

router.post(
  '/',
  authorize('admin', 'receptionist'),
  validate(appointmentSchema),
  asyncHandler(async (req, res) => {
    const [patient, doctor] = await Promise.all([
      Patient.findOne({ _id: req.body.patientId, isActive: true }),
      Doctor.findOne({ _id: req.body.doctorId, isActive: true })
    ]);
    if (!patient) {
      throw new HttpError(400, 'An active patient is required');
    }
    if (!doctor) {
      throw new HttpError(400, 'An active doctor is required');
    }

    const startsAt = req.body.startsAt;
    const reservationKey = await createReservationKey(doctor.id, startsAt);
    const appointment = await Appointment.create({
      ...req.body,
      startsAt,
      reservationKey,
      createdBy: req.user.id
    });
    await recordAudit(req, {
      action: 'appointment.created',
      resourceType: 'appointment',
      resourceId: appointment.id
    });
    res.status(201).json(appointment);
  })
);

router.patch(
  '/:id/status',
  authorize('admin', 'receptionist'),
  validate(appointmentStatusSchema),
  asyncHandler(async (req, res) => {
    const appointment = await Appointment.findById(req.params.id);
    if (!appointment) {
      throw new HttpError(404, 'Appointment not found');
    }
    if (!canTransitionAppointmentStatus(appointment.status, req.body.status)) {
      throw new HttpError(409, `Cannot change appointment from ${appointment.status} to ${req.body.status}`);
    }

    const previousStatus = appointment.status;
    appointment.status = req.body.status;
    if (!isAppointmentReservationActive(req.body.status)) {
      appointment.reservationKey = undefined;
    } else if (!appointment.reservationKey) {
      appointment.reservationKey = await createReservationKey(appointment.doctorId, appointment.startsAt);
    }

    await appointment.save();
    await recordAudit(req, {
      action: 'appointment.status_changed',
      resourceType: 'appointment',
      resourceId: appointment.id,
      metadata: { previousStatus, status: appointment.status }
    });
    res.json(appointment);
  })
);

router.post(
  '/:id/reschedule',
  authorize('admin', 'receptionist'),
  validate(appointmentRescheduleSchema),
  asyncHandler(async (req, res) => {
    assertObjectId(req.params.id, 'Appointment ID');
    const replacement = await runTransaction(async (session) => {
      const current = await Appointment.findById(req.params.id).session(session);
      if (!current) throw new HttpError(404, 'Appointment not found');
      if (!['booked', 'confirmed'].includes(current.status)) {
        throw new HttpError(409, 'Only a booked or confirmed appointment can be rescheduled');
      }
      const doctorId = req.body.doctorId ?? current.doctorId.toString();
      const doctor = await Doctor.findOne({ _id: doctorId, isActive: true }).session(session);
      if (!doctor) throw new HttpError(400, 'An active doctor is required');

      current.status = 'rescheduled';
      current.reservationKey = undefined;
      await current.save({ session });
      const reservationKey = await createReservationKey(doctor.id, req.body.startsAt, session);
      const [next] = await Appointment.create([{
        patientId: current.patientId,
        doctorId: doctor.id,
        startsAt: req.body.startsAt,
        reason: req.body.reason ?? current.reason,
        status: 'booked',
        reservationKey,
        rescheduledFrom: current.id,
        createdBy: req.user.id
      }], { session });
      current.rescheduledTo = next.id;
      await current.save({ session });
      return next;
    });
    await recordAudit(req, {
      action: 'appointment.rescheduled',
      resourceType: 'appointment',
      resourceId: replacement.id,
      metadata: { previousAppointmentId: req.params.id }
    });
    res.status(201).json(replacement);
  })
);

export default router;
