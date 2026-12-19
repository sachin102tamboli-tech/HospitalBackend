import { Router } from 'express';
import { Appointment } from '../models/appointment.js';
import { Doctor } from '../models/doctor.js';
import { Patient } from '../models/patient.js';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { validate } from '../middleware/validate.js';
import { appointmentSchema, appointmentStatusSchema } from '../validation/schemas.js';
import { asyncHandler } from '../utils/async-handler.js';
import { getPagination } from '../utils/pagination.js';
import { HttpError } from '../utils/http-error.js';
import { canTransitionAppointmentStatus, isAppointmentReservationActive } from '../services/appointment-workflow.js';
import { recordAudit } from '../services/audit.js';

const router = Router();
router.use(authenticate);

router.get(
  '/',
  authorize('admin', 'doctor', 'receptionist'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = getPagination(req.query);
    const filter = {};
    if (req.query.status) {
      filter.status = req.query.status;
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
    const reservationKey = `${doctor.id}:${startsAt.toISOString()}`;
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
      appointment.reservationKey = `${appointment.doctorId}:${appointment.startsAt.toISOString()}`;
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

export default router;
