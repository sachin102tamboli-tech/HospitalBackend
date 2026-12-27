import { Router } from 'express';
import { LabOrder } from '../models/lab-order.js';
import { Patient } from '../models/patient.js';
import { Visit } from '../models/visit.js';
import { LabTest } from '../models/lab-test.js';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { validate } from '../middleware/validate.js';
import { labOrderSchema, labOrderUpdateSchema } from '../validation/schemas.js';
import { asyncHandler } from '../utils/async-handler.js';
import { assertObjectId, formatPatient } from '../utils/domain.js';
import { HttpError } from '../utils/http-error.js';
import { recordAudit } from '../services/audit.js';

const router = Router();
router.use(authenticate);

function formatOrder(order) {
  return {
    _id: order.id,
    patient: formatPatient(order.patientId),
    appointment: order.appointmentId?.id ?? order.appointmentId ?? undefined,
    visitId: order.visitId?.id ?? order.visitId ?? undefined,
    testName: order.testName,
    specimen: order.specimen,
    priority: order.priority,
    status: order.status,
    result: order.result,
    resultUnits: order.resultUnits,
    referenceRange: order.referenceRange,
    labTestId: order.labTestId?.id ?? order.labTestId ?? undefined,
    notes: order.notes,
    orderedBy: order.orderedBy ? { name: order.orderedBy.name } : undefined,
    reportedBy: order.verifiedBy ? { name: order.verifiedBy.name } : undefined,
    createdAt: order.createdAt,
    collectedAt: order.collectedAt,
    reportedAt: order.completedAt
  };
}

const populateOrder = (query) => query
  .populate('patientId', 'patientNumber name mobile')
  .populate('orderedBy', 'name')
  .populate('verifiedBy', 'name');

router.get(
  '/',
  authorize('admin', 'doctor', 'nurse', 'lab_technician'),
  asyncHandler(async (req, res) => {
    const filter = {};
    if (req.query.status) filter.status = req.query.status;
    if (req.query.patientId) {
      assertObjectId(req.query.patientId, 'Patient ID');
      filter.patientId = req.query.patientId;
    }
    const items = (await populateOrder(LabOrder.find(filter).sort({ createdAt: -1 }).limit(200)))
      .map(formatOrder);
    res.json({ items });
  })
);

router.post(
  '/',
  authorize('admin', 'doctor'),
  validate(labOrderSchema),
  asyncHandler(async (req, res) => {
    const patient = await Patient.findOne({ _id: req.body.patientId, isActive: true });
    if (!patient) throw new HttpError(400, 'An active patient is required');
    if (req.body.visitId) {
      const visit = await Visit.findOne({ _id: req.body.visitId, patientId: patient.id });
      if (!visit) throw new HttpError(400, 'The linked visit must belong to this patient');
    }
    let testDetails = {};
    if (req.body.labTestId) {
      const test = await LabTest.findOne({ _id: req.body.labTestId, isActive: true });
      if (!test) throw new HttpError(400, 'Select an active laboratory test');
      testDetails = {
        labTestId: test.id,
        testName: test.name,
        specimen: req.body.specimen || test.specimen,
        resultUnits: test.units,
        referenceRange: test.referenceRange
      };
    }
    const order = await LabOrder.create({ ...req.body, ...testDetails, orderedBy: req.user.id });
    await recordAudit(req, {
      action: 'lab_order.created',
      resourceType: 'lab_order',
      resourceId: order.id
    });
    res.status(201).json({ order: formatOrder(await populateOrder(LabOrder.findById(order.id))) });
  })
);

router.patch(
  '/:id',
  authorize('admin', 'lab_technician'),
  validate(labOrderUpdateSchema),
  asyncHandler(async (req, res) => {
    assertObjectId(req.params.id, 'Lab order ID');
    const order = await LabOrder.findById(req.params.id);
    if (!order) throw new HttpError(404, 'Laboratory order not found');
    if (order.status === 'completed' || order.status === 'verified' || order.status === 'cancelled') {
      throw new HttpError(409, 'Completed, verified and cancelled laboratory orders are read-only');
    }
    const next = req.body.status;
    const allowedTransitions = {
      ordered: ['collected', 'cancelled'],
      collected: ['processing', 'cancelled'],
      processing: ['completed']
    };
    if (next && !allowedTransitions[order.status]?.includes(next)) {
      throw new HttpError(409, `Cannot change laboratory order from ${order.status} to ${next}`);
    }
    if (next === 'completed' && !req.body.result?.trim()) {
      throw new HttpError(400, 'A result is required before completing a laboratory order');
    }
    if (next === 'collected') order.collectedAt = new Date();
    if (next === 'processing') order.processedAt = new Date();
    if (next === 'completed') {
      order.completedAt = new Date();
      order.verifiedBy = req.user.id;
    }
    if (next) order.status = next;
    if (req.body.result !== undefined) order.result = req.body.result;
    if (req.body.resultUnits !== undefined) order.resultUnits = req.body.resultUnits;
    if (req.body.referenceRange !== undefined) order.referenceRange = req.body.referenceRange;
    if (req.body.notes !== undefined) order.notes = req.body.notes;
    await order.save();
    await recordAudit(req, {
      action: `lab_order.${next ?? 'updated'}`,
      resourceType: 'lab_order',
      resourceId: order.id
    });
    res.json({ order: formatOrder(await populateOrder(LabOrder.findById(order.id))) });
  })
);

router.post(
  '/:id/verify',
  authorize('admin', 'lab_technician'),
  asyncHandler(async (req, res) => {
    assertObjectId(req.params.id, 'Lab order ID');
    const order = await LabOrder.findById(req.params.id);
    if (!order) throw new HttpError(404, 'Laboratory order not found');
    if (order.status !== 'completed') {
      throw new HttpError(409, 'Only a completed laboratory order can be verified');
    }
    order.status = 'verified';
    order.verifiedBy = req.user.id;
    order.verifiedAt = new Date();
    await order.save();
    await recordAudit(req, {
      action: 'lab_order.verified',
      resourceType: 'lab_order',
      resourceId: order.id
    });
    res.json({ order: formatOrder(await populateOrder(LabOrder.findById(order.id))) });
  })
);

export default router;
