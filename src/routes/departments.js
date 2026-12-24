import { Router } from 'express';
import { Department } from '../models/department.js';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { validate } from '../middleware/validate.js';
import { departmentSchema } from '../validation/schemas.js';
import { asyncHandler } from '../utils/async-handler.js';
import { recordAudit } from '../services/audit.js';
import { HttpError } from '../utils/http-error.js';

const router = Router();
router.use(authenticate);

router.get(
  '/',
  authorize('admin', 'doctor', 'receptionist', 'nurse'),
  asyncHandler(async (req, res) => {
    const filter = req.query.includeInactive === 'true' && req.user.roles.includes('admin')
      ? {}
      : { isActive: true };
    const departments = await Department.find(filter).sort({ name: 1 });
    res.json({ items: departments });
  })
);

router.post(
  '/',
  authorize('admin'),
  validate(departmentSchema),
  asyncHandler(async (req, res) => {
    const department = await Department.create(req.body);
    await recordAudit(req, {
      action: 'department.created',
      resourceType: 'department',
      resourceId: department.id
    });
    res.status(201).json({ department });
  })
);

router.patch(
  '/:id',
  authorize('admin'),
  validate(departmentSchema.partial()),
  asyncHandler(async (req, res) => {
    const department = await Department.findByIdAndUpdate(req.params.id, req.body, {
      new: true,
      runValidators: true
    });
    if (!department) throw new HttpError(404, 'Department not found');
    await recordAudit(req, {
      action: 'department.updated',
      resourceType: 'department',
      resourceId: department.id
    });
    res.json({ department });
  })
);

export default router;
