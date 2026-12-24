import { Router } from 'express';
import { LabTest } from '../models/lab-test.js';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { validate } from '../middleware/validate.js';
import { labTestSchema } from '../validation/schemas.js';
import { asyncHandler } from '../utils/async-handler.js';
import { assertObjectId } from '../utils/domain.js';
import { HttpError } from '../utils/http-error.js';
import { recordAudit } from '../services/audit.js';

const router = Router();
router.use(authenticate);

router.get(
  '/',
  authorize('admin', 'doctor', 'nurse', 'lab_technician'),
  asyncHandler(async (_req, res) => {
    const items = await LabTest.find({ isActive: true }).sort({ name: 1 }).limit(500).lean();
    res.json({ items });
  })
);

router.post(
  '/',
  authorize('admin'),
  validate(labTestSchema),
  asyncHandler(async (req, res) => {
    const test = await LabTest.create({ ...req.body, createdBy: req.user.id });
    await recordAudit(req, {
      action: 'lab_test.created',
      resourceType: 'lab_test',
      resourceId: test.id
    });
    res.status(201).json({ test });
  })
);

router.patch(
  '/:id',
  authorize('admin'),
  validate(labTestSchema.partial()),
  asyncHandler(async (req, res) => {
    assertObjectId(req.params.id, 'Laboratory test ID');
    const test = await LabTest.findByIdAndUpdate(req.params.id, req.body, {
      new: true,
      runValidators: true
    });
    if (!test) throw new HttpError(404, 'Laboratory test not found');
    await recordAudit(req, {
      action: 'lab_test.updated',
      resourceType: 'lab_test',
      resourceId: test.id
    });
    res.json({ test });
  })
);

export default router;
