import { Router } from 'express';
import { AuditLog } from '../models/audit-log.js';
import { Appointment } from '../models/appointment.js';
import { Invoice } from '../models/invoice.js';
import { Patient } from '../models/patient.js';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { asyncHandler } from '../utils/async-handler.js';
import { HttpError } from '../utils/http-error.js';

const router = Router();
router.use(authenticate, authorize('admin', 'billing_staff'));

function dateRange(fromValue, toValue) {
  if (typeof fromValue !== 'string' || typeof toValue !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(fromValue) || !/^\d{4}-\d{2}-\d{2}$/.test(toValue)) {
    throw new HttpError(400, 'from and to must use YYYY-MM-DD format');
  }
  const from = new Date(`${fromValue}T00:00:00.000Z`);
  const to = new Date(`${toValue}T00:00:00.000Z`);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) {
    throw new HttpError(400, 'The reporting date range is invalid');
  }
  to.setUTCDate(to.getUTCDate() + 1);
  return { from, to, fromValue, toValue };
}

router.get(
  '/summary',
  asyncHandler(async (req, res) => {
    const period = dateRange(req.query.from, req.query.to);
    const range = { createdAt: { $gte: period.from, $lt: period.to } };
    const [patients, appointments, invoices, auditCount] = await Promise.all([
      Patient.countDocuments(range),
      Appointment.aggregate([
        { $match: range },
        { $group: { _id: '$status', count: { $sum: 1 } } },
        { $sort: { _id: 1 } }
      ]),
      Invoice.aggregate([
        { $match: range },
        { $group: { _id: '$status', count: { $sum: 1 }, total: { $sum: '$total' } } },
        { $sort: { _id: 1 } }
      ]),
      AuditLog.countDocuments({ createdAt: range.createdAt })
    ]);
    res.json({
      period: { from: period.fromValue, to: period.toValue },
      patients,
      appointments,
      invoices,
      auditCount
    });
  })
);

router.get(
  '/audit',
  authorize('admin'),
  asyncHandler(async (req, res) => {
    const entries = await AuditLog.find()
      .populate('actorId', 'name email')
      .sort({ createdAt: -1 })
      .limit(100);
    res.json({
      items: entries.map((entry) => ({
        _id: entry.id,
        action: entry.action,
        resource: entry.resourceType,
        resourceId: entry.resourceId,
        timestamp: entry.createdAt,
        actor: entry.actorId ? { name: entry.actorId.name, email: entry.actorId.email } : null
      }))
    });
  })
);

export default router;
