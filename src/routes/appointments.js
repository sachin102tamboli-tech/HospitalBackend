import { Router } from 'express';
import { Appointment } from '../models/appointment.js';
import { Doctor } from '../models/doctor.js';
import { Department } from '../models/department.js';
import { Patient } from '../models/patient.js';
import { DoctorSchedule } from '../models/doctor-schedule.js';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { validate } from '../middleware/validate.js';
import { appointmentRescheduleSchema, appointmentSchema, appointmentStatusSchema } from '../validation/schemas.js';
import { asyncHandler } from '../utils/async-handler.js';
import { getPagination } from '../utils/pagination.js';
import { HttpError } from '../utils/http-error.js';
import {
  APPOINTMENT_RESERVATION_ACTIVE_STATUSES,
  canTransitionAppointmentStatus,
  isAppointmentReservationActive
} from '../services/appointment-workflow.js';
import { recordAudit } from '../services/audit.js';
import { assertObjectId, localDateTime } from '../utils/domain.js';
import { runTransaction } from '../utils/transactions.js';

const router = Router();
router.use(authenticate);

async function createReservationKey(doctorId, startsAt, session) {
  if (startsAt <= new Date()) {
    throw new HttpError(400, 'Appointment date and time must be in the future');
  }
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
    status: { $in: APPOINTMENT_RESERVATION_ACTIVE_STATUSES }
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

async function createAppointmentWithReservation(appointmentData) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const reservationKey = await createReservationKey(appointmentData.doctorId, appointmentData.startsAt);
    try {
      return await Appointment.create({ ...appointmentData, reservationKey });
    } catch (error) {
      if (error?.code !== 11000 || !Object.hasOwn(error.keyPattern ?? {}, 'reservationKey')) {
        throw error;
      }
    }
  }
  throw new HttpError(409, 'The doctor has no remaining capacity at this time');
}

router.get(
  '/',
  authorize('admin', 'doctor', 'receptionist', 'nurse'),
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
  authorize('admin', 'receptionist', 'patient'),
  validate(appointmentSchema),
  asyncHandler(async (req, res) => {
    let patientId = req.body.patientId;
    if (req.user.roles.includes('patient') && !req.user.roles.includes('admin') && !req.user.roles.includes('receptionist')) {
      const linkedPatient = await Patient.findOne({ userId: req.user.id, isActive: true });
      if (!linkedPatient || (patientId && linkedPatient.id !== patientId)) {
        throw new HttpError(403, 'Patients can only book appointments for their own linked record');
      }
      patientId = linkedPatient.id;
    }
    if (!patientId) throw new HttpError(400, 'Patient ID is required for this booking');

    const [patient, doctor] = await Promise.all([
      Patient.findOne({ _id: patientId, isActive: true }),
      Doctor.findOne({ _id: req.body.doctorId, isActive: true })
    ]);
    if (!patient) {
      throw new HttpError(404, 'Active patient not found');
    }
    if (!doctor) {
      throw new HttpError(404, 'Active doctor not found');
    }
    const department = doctor.departmentId
      ? await Department.findOne({ _id: doctor.departmentId, isActive: true })
      : null;
    if (!department) throw new HttpError(404, 'Active department not found for this doctor');

    const startsAt = req.body.startsAt;
    const appointment = await createAppointmentWithReservation({
      ...req.body,
      patientId,
      doctorId: doctor.id,
      departmentId: department.id,
      startsAt,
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

router.get(
  '/my',
  authorize('patient'),
  asyncHandler(async (req, res) => {
    const patient = await Patient.findOne({ userId: req.user.id, isActive: true });
    if (!patient) throw new HttpError(404, 'Patient record not found');
    const appointments = await Appointment.find({ patientId: patient.id })
      .populate('patientId', 'patientNumber name mobile')
      .populate({ path: 'doctorId', populate: { path: 'userId', select: 'name email' } })
      .sort({ startsAt: -1 })
      .limit(100);
    res.json({ items: appointments });
  })
);

router.get(
  '/:id',
  authorize('patient', 'admin', 'receptionist'),
  asyncHandler(async (req, res) => {
    assertObjectId(req.params.id, 'Appointment ID');
    const appointment = await Appointment.findById(req.params.id)
      .populate('patientId', 'patientNumber name mobile')
      .populate('departmentId', 'name code')
      .populate({ path: 'doctorId', populate: { path: 'userId', select: 'name email' } });
    if (!appointment) throw new HttpError(404, 'Appointment not found');
    if (req.user.roles.includes('patient') && !req.user.roles.includes('admin') && !req.user.roles.includes('receptionist')) {
      const patient = await Patient.findOne({ userId: req.user.id, isActive: true });
      if (!patient || appointment.patientId.id !== patient.id) {
        throw new HttpError(403, 'Patients can only view their own appointments');
      }
    }
    res.json({ appointment });
  })
);

const cancelAppointment = asyncHandler(async (req, res) => {
  assertObjectId(req.params.id, 'Appointment ID');
  const appointment = await Appointment.findById(req.params.id);
  if (!appointment) throw new HttpError(404, 'Appointment not found');
  if (req.user.roles.includes('patient') && !req.user.roles.includes('admin') && !req.user.roles.includes('receptionist')) {
    const patient = await Patient.findOne({ userId: req.user.id, isActive: true });
    if (!patient || appointment.patientId.toString() !== patient.id) {
      throw new HttpError(403, 'Patients can only cancel their own appointments');
    }
  }
  if (!['booked', 'confirmed'].includes(appointment.status)) {
    throw new HttpError(409, 'Only a booked or confirmed appointment can be cancelled');
  }
  appointment.status = 'cancelled';
  appointment.reservationKey = undefined;
  await appointment.save();
  await recordAudit(req, {
    action: 'appointment.cancelled',
    resourceType: 'appointment',
    resourceId: appointment.id
  });
  res.status(204).end();
});

router.delete('/:id', authorize('patient', 'admin', 'receptionist'), cancelAppointment);
router.patch('/:id/cancel', authorize('patient', 'admin', 'receptionist'), cancelAppointment);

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
      if (!doctor) throw new HttpError(404, 'Active doctor not found');
      const department = doctor.departmentId
        ? await Department.findOne({ _id: doctor.departmentId, isActive: true }).session(session)
        : null;
      if (!department) throw new HttpError(404, 'Active department not found for this doctor');

      current.status = 'rescheduled';
      current.reservationKey = undefined;
      await current.save({ session });
      const reservationKey = await createReservationKey(doctor.id, req.body.startsAt, session);
      const [next] = await Appointment.create([{
        patientId: current.patientId,
        doctorId: doctor.id,
        departmentId: department.id,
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
