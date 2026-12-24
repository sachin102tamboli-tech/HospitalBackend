import { Router } from 'express';
import { Appointment } from '../models/appointment.js';
import { Doctor } from '../models/doctor.js';
import { DoctorSchedule } from '../models/doctor-schedule.js';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { validate } from '../middleware/validate.js';
import { scheduleSchema } from '../validation/schemas.js';
import { asyncHandler } from '../utils/async-handler.js';
import { assertObjectId, localTimeToUtc } from '../utils/domain.js';
import { HttpError } from '../utils/http-error.js';
import { recordAudit } from '../services/audit.js';

const router = Router();
router.use(authenticate);

router.get(
  '/',
  authorize('admin', 'doctor', 'receptionist'),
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
  authorize('admin', 'doctor', 'receptionist'),
  asyncHandler(async (req, res) => {
    assertObjectId(req.params.doctorId, 'Doctor ID');
    const dateText = String(req.query.date ?? '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateText)) {
      throw new HttpError(400, 'date must use YYYY-MM-DD format');
    }
    const date = new Date(`${dateText}T00:00:00.000Z`);
    if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== dateText) {
      throw new HttpError(400, 'date is invalid');
    }
    const doctor = await Doctor.findOne({ _id: req.params.doctorId, isActive: true });
    if (!doctor) throw new HttpError(404, 'Active doctor not found');
    const schedules = await DoctorSchedule.find({
      doctorId: doctor.id,
      dayOfWeek: date.getUTCDay(),
      effectiveFrom: { $lte: date },
      $or: [{ effectiveTo: null }, { effectiveTo: { $gte: date } }]
    }).sort({ startTime: 1 });
    const slots = [];
    for (const schedule of schedules) {
      const unavailable = schedule.unavailableDates.some(
        (item) => item.toISOString().slice(0, 10) === dateText
      );
      if (unavailable) continue;
      const [startHour, startMinute] = schedule.startTime.split(':').map(Number);
      const [endHour, endMinute] = schedule.endTime.split(':').map(Number);
      let minutes = startHour * 60 + startMinute;
      const end = endHour * 60 + endMinute;
      while (minutes + schedule.slotDurationMinutes <= end) {
        const localTime = `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
        const startsAt = localTimeToUtc(dateText, localTime, schedule.timeZone);
        if (startsAt <= new Date()) {
          minutes += schedule.slotDurationMinutes;
          continue;
        }
        const occupied = await Appointment.countDocuments({
          doctorId: doctor.id,
          startsAt,
          status: { $in: ['booked', 'confirmed', 'checked_in', 'in_consultation'] }
        });
        slots.push({
          startsAt,
          capacity: schedule.capacity,
          remaining: Math.max(0, schedule.capacity - occupied)
        });
        minutes += schedule.slotDurationMinutes;
      }
    }
    res.json({ doctorId: doctor.id, date: dateText, slots });
  })
);

export default router;
