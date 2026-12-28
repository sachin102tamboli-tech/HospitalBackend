import { Router } from 'express';
import { z } from 'zod';
import { BED_ROOM_TYPES, BED_UNIT_TYPES, Bed } from '../models/bed.js';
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
    if (req.query.available !== undefined) {
      if (!['true', 'false'].includes(req.query.available)) throw new HttpError(400, 'available must be true or false');
      filter.isOccupied = req.query.available !== 'true';
    }
    if (req.query.unitType !== undefined) {
      if (!BED_UNIT_TYPES.includes(req.query.unitType)) throw new HttpError(400, 'Invalid care unit type');
      filter.unitType = req.query.unitType;
    }
    if (req.query.roomType !== undefined) {
      if (!BED_ROOM_TYPES.includes(req.query.roomType)) throw new HttpError(400, 'Invalid room type');
      filter.roomType = req.query.roomType;
    }
    if (req.query.ward !== undefined) {
      if (typeof req.query.ward !== 'string' || req.query.ward.trim().length > 80) {
        throw new HttpError(400, 'ward must be a string of at most 80 characters');
      }
      if (req.query.ward.trim()) filter.ward = req.query.ward.trim();
    }
    if (req.query.includeInactive !== 'true' || !req.user.roles.includes('admin')) {
      filter.isActive = true;
    }
    const items = await Bed.find(filter).sort({ ward: 1, room: 1, bedNumber: 1 });
    res.json({ items });
  })
);

router.get(
  '/census',
  authorize('admin', 'doctor', 'nurse', 'receptionist'),
  asyncHandler(async (req, res) => {
    const groups = await Bed.aggregate([
      { $match: { isActive: true } },
      {
        $group: {
          _id: {
            unitType: { $ifNull: ['$unitType', 'general'] },
            roomType: { $ifNull: ['$roomType', 'shared'] }
          },
          total: { $sum: 1 },
          occupied: { $sum: { $cond: ['$isOccupied', 1, 0] } }
        }
      },
      { $sort: { '_id.unitType': 1, '_id.roomType': 1 } }
    ]);
    const items = groups.map((group) => ({
      unitType: group._id.unitType,
      roomType: group._id.roomType,
      total: group.total,
      occupied: group.occupied,
      available: group.total - group.occupied
    }));
    res.json({
      items,
      totals: items.reduce((totals, item) => ({
        total: totals.total + item.total,
        occupied: totals.occupied + item.occupied,
        available: totals.available + item.available
      }), { total: 0, occupied: 0, available: 0 })
    });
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
    const placementFields = ['ward', 'room', 'bedNumber', 'unitType', 'roomType', 'dailyRate', 'amenities'];
    if (bed.isOccupied && placementFields.some((field) => Object.hasOwn(req.body, field))) {
      throw new HttpError(409, 'An occupied bed cannot be changed; transfer or discharge the patient first');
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
