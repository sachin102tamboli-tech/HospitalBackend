import { Router } from 'express';
import { Doctor } from '../models/doctor.js';
import { DoctorSchedule } from '../models/doctor-schedule.js';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { validate } from '../middleware/validate.js';
import { scheduleSchema } from '../validation/schemas.js';
import { asyncHandler } from '../utils/async-handler.js';
import { assertObjectId } from '../utils/domain.js';
import { HttpError } from '../utils/http-error.js';
import { recordAudit } from '../services/audit.js';
import { getDoctorAvailability, parseAppointmentDate } from '../services/doctor-availability.js';

const router = Router();

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const filter = {};
    if (req.query.doctorId) {
      assertObjectId(req.query.doctorId, 'Doctor ID');
      filter.doctorId = req.query.doctorId;
    }
    const schedules = await DoctorSchedule.find(filter)
      .populate({ path: 'doctorId', populate: { path: 'userId', select: 'name' } })
      .sort({ doctorId: 1, dayOfWeek: 1, startTime: 1 });
    res.json({ items: schedules });
  })
);

router.post(
  '/',
  authenticate,
  authorize('admin'),
  validate(scheduleSchema),
  asyncHandler(async (req, res) => {
    if (req.body.startTime >= req.body.endTime) {
      throw new HttpError(400, 'Schedule end time must be after start time');
    }
    const doctor = await Doctor.findOne({ _id: req.body.doctorId, isActive: true });
    if (!doctor) throw new HttpError(400, 'An active doctor is required');
    const existing = await DoctorSchedule.find({ doctorId: doctor.id, dayOfWeek: req.body.dayOfWeek });
    if (existing.some((schedule) => schedule.timeZone !== req.body.timeZone)) {
      throw new HttpError(409, 'All working hours for a doctor must use the same timezone');
    }
    const overlaps = existing.some((schedule) =>
      req.body.startTime < schedule.endTime && req.body.endTime > schedule.startTime &&
      req.body.effectiveFrom <= (schedule.effectiveTo ?? new Date('9999-12-31')) &&
      (req.body.effectiveTo ?? new Date('9999-12-31')) >= schedule.effectiveFrom
    );
    if (overlaps) throw new HttpError(409, 'This schedule overlaps an existing working-hours rule');
    const schedule = await DoctorSchedule.create(req.body);
    await recordAudit(req, {
      action: 'doctor_schedule.created',
      resourceType: 'doctor_schedule',
      resourceId: schedule.id
    });
    res.status(201).json({ schedule });
  })
);

router.delete(
  '/:id',
  authenticate,
  authorize('admin'),
  asyncHandler(async (req, res) => {
    const schedule = await DoctorSchedule.findByIdAndDelete(req.params.id);
    if (!schedule) throw new HttpError(404, 'Schedule not found');
    await recordAudit(req, {
      action: 'doctor_schedule.deleted',
      resourceType: 'doctor_schedule',
      resourceId: schedule.id
    });
    res.status(204).end();
  })
);

router.get(
  '/:doctorId/availability',
  asyncHandler(async (req, res) => {
    assertObjectId(req.params.doctorId, 'Doctor ID');
    const dateText = String(req.query.date ?? '');
    parseAppointmentDate(dateText);
    const [{ slots }] = await getDoctorAvailability(req.params.doctorId, [dateText]);
    res.json({ doctorId: req.params.doctorId, date: dateText, slots });
  })
);

export default router;
