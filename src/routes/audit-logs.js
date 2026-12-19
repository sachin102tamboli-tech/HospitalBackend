import { Router } from 'express';
import { AuditLog } from '../models/audit-log.js';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { asyncHandler } from '../utils/async-handler.js';
import { getPagination } from '../utils/pagination.js';

const router = Router();
router.use(authenticate, authorize('admin'));

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = getPagination(req.query);
    const filter = {};
    if (typeof req.query.action === 'string') {
      filter.action = req.query.action;
    }
    if (typeof req.query.resourceType === 'string') {
      filter.resourceType = req.query.resourceType;
    }
    const [data, total] = await Promise.all([
      AuditLog.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).populate('actorId', 'name email'),
      AuditLog.countDocuments(filter)
    ]);

    res.json({ data, page, limit, total });
  })
);

export default router;
