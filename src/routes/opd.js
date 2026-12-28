import { Router } from 'express';
import { Appointment } from '../models/appointment.js';
import { Doctor } from '../models/doctor.js';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { asyncHandler } from '../utils/async-handler.js';
import { getPagination } from '../utils/pagination.js';
import { HttpError } from '../utils/http-error.js';

const router = Router();
router.use(authenticate, authorize('admin', 'doctor', 'receptionist', 'nurse'));

router.get(
  '/queue',
  asyncHandler(async (req, res) => {
    const activeQueueStatuses = ['checked_in', 'in_consultation'];
    const filter = { status: { $in: activeQueueStatuses } };
    if (req.query.status !== undefined) {
      if (typeof req.query.status !== 'string' || !activeQueueStatuses.includes(req.query.status)) {
        throw new HttpError(400, 'OPD queue status must be checked_in or in_consultation');
      }
      filter.status = req.query.status;
    }
    if (req.user.roles.includes('doctor') && !req.user.roles.includes('admin')) {
      const doctor = await Doctor.findOne({ userId: req.user.id, isActive: true });
      if (!doctor) throw new HttpError(403, 'No active doctor profile is linked to this account');
      filter.doctorId = doctor.id;
    }

    const { page, limit, skip } = getPagination(req.query);
    const [appointments, total] = await Promise.all([
      Appointment.find(filter)
        .populate('patientId', 'patientNumber name mobile')
        .populate({ path: 'doctorId', select: 'departmentId', populate: { path: 'userId', select: 'name' } })
        .sort({ startsAt: 1, createdAt: 1 })
        .skip(skip)
        .limit(limit),
      Appointment.countDocuments(filter)
    ]);
    res.json({
      items: appointments.map((appointment, index) => ({
        ...appointment.toObject(),
        queuePosition: skip + index + 1,
      })),
      page,
      limit,
      total
    });
  })
);

export default router;
