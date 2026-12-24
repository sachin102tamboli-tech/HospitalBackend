import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { User } from '../models/user.js';
import { Doctor } from '../models/doctor.js';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { validate } from '../middleware/validate.js';
import { createUserSchema, userStatusSchema } from '../validation/schemas.js';
import { asyncHandler } from '../utils/async-handler.js';
import { recordAudit } from '../services/audit.js';
import { runTransaction } from '../utils/transactions.js';
import { assertObjectId } from '../utils/domain.js';
import { HttpError } from '../utils/http-error.js';

const router = Router();

router.use(authenticate, authorize('admin'));

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const users = await User.find().sort({ createdAt: -1 }).limit(100);
    const doctorProfiles = await Doctor.find({ userId: { $in: users.map((user) => user.id) } }).select('userId');
    const usersWithDoctorProfiles = new Set(doctorProfiles.map((doctor) => doctor.userId.toString()));
    res.json(users.map((user) => ({
      id: user.id,
      name: user.name,
      email: user.email,
      roles: user.roles,
      departmentId: user.departmentId,
      isActive: user.isActive,
      hasDoctorProfile: usersWithDoctorProfiles.has(user.id),
      createdAt: user.createdAt
    })));
  })
);

router.post(
  '/',
  validate(createUserSchema),
  asyncHandler(async (req, res) => {
    const { name, email, password, roles, departmentId, doctorProfile } = req.body;
    const passwordHash = await bcrypt.hash(password, 12);
    const user = await runTransaction(async (session) => {
      const [createdUser] = await User.create([{
        name,
        email,
        passwordHash,
        roles,
        departmentId: departmentId ?? doctorProfile?.departmentId ?? null
      }], { session });
      if (doctorProfile) {
        await Doctor.create([{
          userId: createdUser.id,
          ...doctorProfile,
          departmentId: doctorProfile.departmentId ?? departmentId ?? null
        }], { session });
      }
      return createdUser;
    });
    await recordAudit(req, {
      action: 'user.created',
      resourceType: 'user',
      resourceId: user.id,
      metadata: { roles: user.roles }
    });

    res.status(201).json({
      id: user.id,
      name: user.name,
      email: user.email,
      roles: user.roles,
      departmentId: user.departmentId,
      isActive: user.isActive,
      hasDoctorProfile: Boolean(doctorProfile)
    });
  })
);

router.patch(
  '/:id/status',
  validate(userStatusSchema),
  asyncHandler(async (req, res) => {
    assertObjectId(req.params.id, 'User ID');
    const { isActive } = req.body;
    const target = await User.findById(req.params.id);
    if (!target) throw new HttpError(404, 'User not found');
    if (!isActive && target.id === req.user.id) {
      throw new HttpError(409, 'You cannot deactivate your own account');
    }
    if (!isActive && target.isActive && target.roles.includes('admin')) {
      const activeAdmins = await User.countDocuments({ roles: 'admin', isActive: true });
      if (activeAdmins <= 1) throw new HttpError(409, 'The last active administrator cannot be deactivated');
    }
    const user = await User.findByIdAndUpdate(req.params.id, {
      $set: { isActive },
      ...(!isActive ? { $inc: { tokenVersion: 1 } } : {})
    }, { new: true, runValidators: true });
    if (!user) {
      throw new HttpError(404, 'User not found');
    }

    await recordAudit(req, {
      action: isActive ? 'user.activated' : 'user.deactivated',
      resourceType: 'user',
      resourceId: user.id
    });
    return res.json({ id: user.id, isActive: user.isActive });
  })
);

export default router;
