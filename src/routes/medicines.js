import { Router } from 'express';
import { Medicine } from '../models/medicine.js';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { validate } from '../middleware/validate.js';
import { medicineSchema } from '../validation/schemas.js';
import { asyncHandler } from '../utils/async-handler.js';
import { assertObjectId } from '../utils/domain.js';
import { HttpError } from '../utils/http-error.js';
import { recordAudit } from '../services/audit.js';

const router = Router();
router.use(authenticate);

router.get(
  '/',
  authorize('admin', 'doctor', 'pharmacist'),
  asyncHandler(async (req, res) => {
    const filter = { isActive: true };
    const search = typeof req.query.search === 'string' ? req.query.search : req.query.q;
    if (typeof search === 'string' && search.trim()) {
      const pattern = { $regex: search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
      filter.$or = [{ name: pattern }, { activeIngredient: pattern }];
    }
    const items = await Medicine.find(filter).sort({ name: 1 }).limit(100);
    res.json({ items });
  })
);

router.get(
  '/:id/strengths',
  authorize('admin', 'doctor', 'pharmacist'),
  asyncHandler(async (req, res) => {
    assertObjectId(req.params.id, 'Medicine ID');
    const medicine = await Medicine.findOne({ _id: req.params.id, isActive: true })
      .select('name activeIngredient strengths');
    if (!medicine) throw new HttpError(404, 'Medicine not found');
    res.json({
      medicine: {
        _id: medicine.id,
        name: medicine.name,
        activeIngredient: medicine.activeIngredient
      },
      alternatives: medicine.strengths
    });
  })
);

router.post(
  '/',
  authorize('admin'),
  validate(medicineSchema),
  asyncHandler(async (req, res) => {
    const medicine = await Medicine.create(req.body);
    await recordAudit(req, {
      action: 'medicine_catalogue.created',
      resourceType: 'medicine',
      resourceId: medicine.id
    });
    res.status(201).json({ medicine });
  })
);

router.patch(
  '/:id',
  authorize('admin'),
  validate(medicineSchema.partial()),
  asyncHandler(async (req, res) => {
    assertObjectId(req.params.id, 'Medicine ID');
    const medicine = await Medicine.findByIdAndUpdate(req.params.id, req.body, {
      new: true,
      runValidators: true
    });
    if (!medicine) throw new HttpError(404, 'Medicine not found');
    await recordAudit(req, {
      action: 'medicine_catalogue.updated',
      resourceType: 'medicine',
      resourceId: medicine.id
    });
    res.json({ medicine });
  })
);

export default router;
