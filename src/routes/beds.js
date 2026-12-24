import { Router } from 'express';
import { z } from 'zod';
import { Bed } from '../models/bed.js';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { validate } from '../middleware/validate.js';
import { bedSchema } from '../validation/schemas.js';
import { asyncHandler } from '../utils/async-handler.js';
import { assertObjectId } from '../utils/domain.js';
import { HttpError } from '../utils/http-error.js';
import { recordAudit } from '../services/audit.js';

const router = Router();
router.use(authenticate);

router.get(
  '/',
  authorize('admin', 'doctor', 'nurse', 'receptionist'),
  asyncHandler(async (req, res) => {
    const filter = {};
    if (req.query.available === 'true') filter.isOccupied = false;
    if (req.query.includeInactive !== 'true' || !req.user.roles.includes('admin')) {
      filter.isActive = true;
    }
    const items = await Bed.find(filter).sort({ ward: 1, room: 1, bedNumber: 1 });
    res.json({ items });
  })
);

router.post(
  '/',
  authorize('admin'),
  validate(bedSchema),
  asyncHandler(async (req, res) => {
    const bed = await Bed.create(req.body);
    await recordAudit(req, {
      action: 'bed.created',
      resourceType: 'bed',
      resourceId: bed.id
    });
    res.status(201).json({ bed });
  })
);

router.patch(
  '/:id',
  authorize('admin'),
  validate(bedSchema.partial().extend({ isActive: z.boolean().optional() })),
  asyncHandler(async (req, res) => {
    assertObjectId(req.params.id, 'Bed ID');
    const bed = await Bed.findById(req.params.id);
    if (!bed) throw new HttpError(404, 'Bed not found');
    if (bed.isOccupied && req.body.isActive === false) {
      throw new HttpError(409, 'An occupied bed cannot be deactivated');
    }
    Object.assign(bed, req.body);
    await bed.save();
    await recordAudit(req, {
      action: 'bed.updated',
      resourceType: 'bed',
      resourceId: bed.id
    });
    res.json({ bed });
  })
);

export default router;
