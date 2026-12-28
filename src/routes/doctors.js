import { Router } from 'express';
import { Doctor } from '../models/doctor.js';
import { User } from '../models/user.js';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { validate } from '../middleware/validate.js';
import { createDoctorSchema, updateDoctorSchema } from '../validation/schemas.js';
import { asyncHandler } from '../utils/async-handler.js';
import { HttpError } from '../utils/http-error.js';
import { recordAudit } from '../services/audit.js';
import { assertObjectId } from '../utils/domain.js';
import { getDoctorAvailability } from '../services/doctor-availability.js';

const router = Router();

router.get(
  '/:id/slots',
  asyncHandler(async (req, res) => {
    assertObjectId(req.params.id, 'Doctor ID');
    const [{ slots }] = await getDoctorAvailability(req.params.id, [req.query.date]);
    res.json({ doctorId: req.params.id, date: req.query.date, slots });
  })
);

router.get(
  '/:id/availability',
  asyncHandler(async (req, res) => {
    assertObjectId(req.params.id, 'Doctor ID');
    const from = req.query.from ?? new Date().toISOString().slice(0, 10);
    const daysText = req.query.days ?? '30';
    if (typeof from !== 'string') throw new HttpError(400, 'from must use YYYY-MM-DD format');
    if (typeof daysText !== 'string' || !/^\d+$/.test(daysText)) {
      throw new HttpError(400, 'days must be an integer from 1 to 90');
    }
    const days = Number(daysText);
    if (days < 1 || days > 90) throw new HttpError(400, 'days must be an integer from 1 to 90');
    const fromDate = new Date(`${from}T00:00:00.000Z`);
    if (Number.isNaN(fromDate.getTime()) || fromDate.toISOString().slice(0, 10) !== from) {
      throw new HttpError(400, 'from is invalid');
    }
    const dateTexts = Array.from({ length: days }, (_, offset) => {
      const date = new Date(fromDate);
      date.setUTCDate(date.getUTCDate() + offset);
      return date.toISOString().slice(0, 10);
    });
    const availability = await getDoctorAvailability(req.params.id, dateTexts);
    res.json({
      doctorId: req.params.id,
      from,
      days,
      dates: availability.filter(({ slots }) => slots.length > 0)
        .map(({ date, slots }) => ({ date, availableSlots: slots.length }))
    });
  })
);

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const doctors = await Doctor.find({ isActive: true })
      .populate('userId', 'name email')
      .populate('departmentId', 'name code')
      .sort({ createdAt: -1 });
    res.json(doctors);
  })
);

router.post(
  '/',
  authenticate,
  authorize('admin'),
  validate(createDoctorSchema),
  asyncHandler(async (req, res) => {
    const doctorUser = await User.findOne({ _id: req.body.userId, roles: 'doctor', isActive: true });
    if (!doctorUser) {
      throw new HttpError(400, 'userId must reference an active doctor account');
    }
    const doctor = await Doctor.create(req.body);
    await recordAudit(req, {
      action: 'doctor.created',
      resourceType: 'doctor',
      resourceId: doctor.id
    });
    res.status(201).json(doctor);
  })
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    assertObjectId(req.params.id, 'Doctor ID');
    const doctor = await Doctor.findOne({ _id: req.params.id, isActive: true })
      .populate('userId', 'name email')
      .populate('departmentId', 'name code');
    if (!doctor) throw new HttpError(404, 'Active doctor not found');
    res.json({ doctor });
  })
);

router.patch(
  '/:id',
  authenticate,
  authorize('admin'),
  validate(updateDoctorSchema),
  asyncHandler(async (req, res) => {
    const doctor = await Doctor.findByIdAndUpdate(req.params.id, req.body, { new: true, runValidators: true });
    if (!doctor) {
      throw new HttpError(404, 'Doctor not found');
    }
    await recordAudit(req, {
      action: 'doctor.updated',
      resourceType: 'doctor',
      resourceId: doctor.id,
      metadata: { changedFields: Object.keys(req.body) }
    });
    res.json(doctor);
  })
);

export default router;
