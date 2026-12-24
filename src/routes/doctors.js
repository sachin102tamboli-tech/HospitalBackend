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

const router = Router();
router.use(authenticate);

router.get(
  '/',
  authorize('admin', 'doctor', 'receptionist', 'nurse'),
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

router.patch(
  '/:id',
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
