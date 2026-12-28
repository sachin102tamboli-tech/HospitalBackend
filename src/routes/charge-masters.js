import { Router } from 'express';
import { z } from 'zod';
import { ChargeMaster } from '../models/charge-master.js';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { validate } from '../middleware/validate.js';
import { chargeMasterSchema } from '../validation/schemas.js';
import { asyncHandler } from '../utils/async-handler.js';
import { assertObjectId } from '../utils/domain.js';
import { HttpError } from '../utils/http-error.js';
import { recordAudit } from '../services/audit.js';

const router = Router();
router.use(authenticate);

router.get(
  '/',
  authorize('admin', 'receptionist', 'billing_staff'),
  asyncHandler(async (req, res) => {
    const filter = {};
    if (req.query.includeInactive === 'true' && req.user.roles.includes('admin')) {
      filter.isActive = { $in: [true, false] };
    } else {
      filter.isActive = true;
    }
    const items = await ChargeMaster.find(filter).sort({ category: 1, name: 1 });
    res.json({ items });
  })
);

router.post(
  '/',
  authorize('admin'),
  validate(chargeMasterSchema),
  asyncHandler(async (req, res) => {
    const charge = await ChargeMaster.create({ ...req.body, createdBy: req.user.id });
    await recordAudit(req, {
      action: 'ipd_charge_master.created',
      resourceType: 'ipd_charge_master',
      resourceId: charge.id
    });
    res.status(201).json({ charge });
  })
);

router.patch(
  '/:id',
  authorize('admin'),
  validate(chargeMasterSchema.partial().extend({ isActive: z.boolean().optional() })),
  asyncHandler(async (req, res) => {
    assertObjectId(req.params.id, 'Charge master ID');
    const charge = await ChargeMaster.findById(req.params.id);
    if (!charge) throw new HttpError(404, 'Charge master item not found');
    Object.assign(charge, req.body);
    await charge.save();
    await recordAudit(req, {
      action: 'ipd_charge_master.updated',
      resourceType: 'ipd_charge_master',
      resourceId: charge.id
    });
    res.json({ charge });
  })
);

export default router;
