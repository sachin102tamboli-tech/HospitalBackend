import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { User } from '../models/user.js';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { validate } from '../middleware/validate.js';
import { createUserSchema } from '../validation/schemas.js';
import { asyncHandler } from '../utils/async-handler.js';
import { recordAudit } from '../services/audit.js';

const router = Router();

router.use(authenticate, authorize('admin'));

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const users = await User.find().sort({ createdAt: -1 }).limit(100);
    res.json(users.map((user) => ({
      id: user.id,
      name: user.name,
      email: user.email,
      roles: user.roles,
      departmentId: user.departmentId,
      isActive: user.isActive,
      createdAt: user.createdAt
    })));
  })
);

router.post(
  '/',
  validate(createUserSchema),
  asyncHandler(async (req, res) => {
    const { name, email, password, roles, departmentId } = req.body;
    const passwordHash = await bcrypt.hash(password, 12);
    const user = await User.create({
      name,
      email,
      passwordHash,
      roles,
      departmentId: departmentId ?? null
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
      isActive: user.isActive
    });
  })
);

router.patch(
  '/:id/status',
  asyncHandler(async (req, res) => {
    const isActive = req.body?.isActive;
    if (typeof isActive !== 'boolean') {
      return res.status(400).json({ error: 'isActive must be a boolean' });
    }

    const update = { isActive };
    if (!isActive) {
      update.$inc = { tokenVersion: 1 };
    }
    const user = await User.findByIdAndUpdate(req.params.id, update, { new: true, runValidators: true });

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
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
