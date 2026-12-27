import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { validate } from '../middleware/validate.js';
import { asyncHandler } from '../utils/async-handler.js';
import { assertObjectId } from '../utils/domain.js';
import { HttpError } from '../utils/http-error.js';
import { recordAudit } from '../services/audit.js';
import {
  ImagingOrder, EmergencyEncounter, SurgeryRequest,
  InsurancePolicy, InsuranceClaim, BloodUnit, BloodRequest
} from '../models/expanded-modules.js';

const router = Router();
router.use(authenticate);
const objectId = z.string().regex(/^[a-f\d]{24}$/i);

const imagingSchema = z.object({
  patientId: objectId,
  visitId: objectId,
  orderingDoctorId: objectId,
  modality: z.enum(['X-Ray', 'CT', 'MRI', 'Ultrasound']),
  bodyArea: z.string().trim().min(1).max(120),
  clinicalNote: z.string().trim().max(2000).optional(),
  priority: z.enum(['routine', 'urgent', 'critical']).optional()
});

router.post('/imaging-orders', authorize('admin', 'doctor'), validate(imagingSchema), asyncHandler(async (req, res) => {
  const order = await ImagingOrder.create(req.body);
  await recordAudit(req, { action: 'imaging_order.created', resourceType: 'imaging_order', resourceId: order.id });
  res.status(201).json({ order });
}));
router.get('/imaging-orders', authorize('admin', 'doctor', 'nurse'), asyncHandler(async (req, res) => {
  const filter = req.query.status ? { status: req.query.status } : {};
  if (req.query.patientId) { assertObjectId(req.query.patientId, 'Patient ID'); filter.patientId = req.query.patientId; }
  res.json({ items: await ImagingOrder.find(filter).sort({ createdAt: -1 }).limit(200) });
}));
router.patch('/imaging-orders/:id/status', authorize('admin', 'doctor', 'nurse'), validate(z.object({ status: z.enum(['ordered', 'scheduled', 'in_progress', 'completed', 'verified', 'cancelled']), scheduledAt: z.coerce.date().optional() })), asyncHandler(async (req, res) => {
  assertObjectId(req.params.id, 'Imaging order ID');
  const order = await ImagingOrder.findById(req.params.id);
  if (!order) throw new HttpError(404, 'Imaging order not found');
  Object.assign(order, req.body);
  await order.save();
  await recordAudit(req, { action: 'imaging_order.status_changed', resourceType: 'imaging_order', resourceId: order.id, metadata: { status: req.body.status } });
  res.json({ order });
}));
router.post('/imaging-orders/:id/images', authorize('admin', 'nurse', 'doctor'), validate(z.object({ storageReference: z.string().trim().min(1).max(500), fileName: z.string().trim().max(255).optional(), contentType: z.string().trim().max(100).optional() })), asyncHandler(async (req, res) => {
  assertObjectId(req.params.id, 'Imaging order ID');
  const order = await ImagingOrder.findById(req.params.id);
  if (!order) throw new HttpError(404, 'Imaging order not found');
  order.imageReferences.push({ ...req.body, uploadedBy: req.user.id, uploadedAt: new Date() });
  await order.save();
  await recordAudit(req, { action: 'imaging_order.image_uploaded', resourceType: 'imaging_order', resourceId: order.id });
  res.status(201).json({ order });
}));
router.post('/imaging-orders/:id/reports', authorize('admin', 'doctor'), validate(z.object({ text: z.string().trim().max(10000).optional(), findings: z.string().trim().max(5000).optional(), impression: z.string().trim().max(5000).optional() })), asyncHandler(async (req, res) => {
  assertObjectId(req.params.id, 'Imaging order ID');
  const order = await ImagingOrder.findById(req.params.id);
  if (!order) throw new HttpError(404, 'Imaging order not found');
  order.report = { ...order.report?.toObject?.(), ...req.body, authorId: req.user.id, status: 'draft', version: (order.report?.version ?? 0) + 1 };
  await order.save();
  await recordAudit(req, { action: 'imaging_report.created', resourceType: 'imaging_order', resourceId: order.id });
  res.status(201).json({ order });
}));
router.post('/imaging-reports/:id/verify', authorize('admin', 'doctor'), asyncHandler(async (req, res) => {
  assertObjectId(req.params.id, 'Imaging order ID');
  const order = await ImagingOrder.findById(req.params.id);
  if (!order) throw new HttpError(404, 'Imaging order not found');
  if (order.status === 'cancelled') throw new HttpError(409, 'A cancelled imaging order cannot be verified');
  order.report.status = 'verified';
  order.report.verifiedBy = req.user.id;
  order.report.verifiedAt = new Date();
  order.status = 'verified';
  await order.save();
  await recordAudit(req, { action: 'imaging_report.verified', resourceType: 'imaging_order', resourceId: order.id });
  res.json({ order });
}));

router.post('/ultrasound-orders', authorize('admin', 'doctor'), validate(imagingSchema.omit({ modality: true })), asyncHandler(async (req, res) => {
  const order = await ImagingOrder.create({ ...req.body, modality: 'Ultrasound' });
  await recordAudit(req, { action: 'ultrasound_order.created', resourceType: 'imaging_order', resourceId: order.id });
  res.status(201).json({ order });
}));
router.get('/ultrasound-orders', authorize('admin', 'doctor', 'nurse'), asyncHandler(async (req, res) => {
  res.json({ items: await ImagingOrder.find({ modality: 'Ultrasound' }).sort({ createdAt: -1 }).limit(200) });
}));

router.post('/emergency-encounters', authorize('admin', 'doctor', 'nurse', 'receptionist'), validate(z.object({ patientId: objectId.optional(), walkInName: z.string().trim().max(120).optional(), triagePriority: z.enum(['resuscitation', 'emergency', 'urgent', 'less_urgent', 'non_urgent']), initialObservations: z.string().trim().max(5000).optional(), visitId: objectId.optional() })), asyncHandler(async (req, res) => {
  const encounter = await EmergencyEncounter.create({ ...req.body, createdBy: req.user.id });
  await recordAudit(req, { action: 'emergency_encounter.created', resourceType: 'emergency_encounter', resourceId: encounter.id });
  res.status(201).json({ encounter });
}));
router.get('/emergency-queue', authorize('admin', 'doctor', 'nurse', 'receptionist'), asyncHandler(async (req, res) => {
  res.json({ items: await EmergencyEncounter.find({ status: { $nin: ['discharged', 'transferred', 'cancelled'] } }).sort({ triagePriority: 1, createdAt: 1 }).limit(200) });
}));
router.patch('/emergency-encounters/:id/status', authorize('admin', 'doctor', 'nurse'), validate(z.object({ status: z.enum(['waiting', 'triaged', 'in_care', 'admitted', 'discharged', 'transferred', 'cancelled']), initialObservations: z.string().trim().max(5000).optional() })), asyncHandler(async (req, res) => {
  assertObjectId(req.params.id, 'Emergency encounter ID');
  const encounter = await EmergencyEncounter.findById(req.params.id);
  if (!encounter) throw new HttpError(404, 'Emergency encounter not found');
  Object.assign(encounter, req.body);
  await encounter.save();
  await recordAudit(req, { action: 'emergency_encounter.status_changed', resourceType: 'emergency_encounter', resourceId: encounter.id });
  res.json({ encounter });
}));

router.post('/surgery-requests', authorize('admin', 'doctor'), validate(z.object({ patientId: objectId, visitId: objectId.optional(), surgeonId: objectId.optional(), procedureName: z.string().trim().min(1).max(200), preOperativeChecklist: z.array(z.string().trim().max(200)).optional(), room: z.string().trim().max(80).optional(), team: z.array(objectId).optional(), scheduledAt: z.coerce.date().optional() })), asyncHandler(async (req, res) => {
  const surgery = await SurgeryRequest.create({ ...req.body, createdBy: req.user.id });
  await recordAudit(req, { action: 'surgery_request.created', resourceType: 'surgery_request', resourceId: surgery.id });
  res.status(201).json({ surgeryRequest: surgery });
}));
router.get('/ot/schedule', authorize('admin', 'doctor', 'nurse'), asyncHandler(async (req, res) => res.json({ items: await SurgeryRequest.find({ status: { $ne: 'cancelled' } }).sort({ scheduledAt: 1 }).limit(200) })));
router.patch('/surgery-requests/:id/status', authorize('admin', 'doctor', 'nurse'), validate(z.object({ status: z.enum(['requested', 'approved', 'scheduled', 'in_progress', 'completed', 'cancelled']), postOperativeNotes: z.string().trim().max(5000).optional(), scheduledAt: z.coerce.date().optional(), room: z.string().trim().max(80).optional() })), asyncHandler(async (req, res) => {
  assertObjectId(req.params.id, 'Surgery request ID');
  const surgery = await SurgeryRequest.findById(req.params.id);
  if (!surgery) throw new HttpError(404, 'Surgery request not found');
  Object.assign(surgery, req.body);
  await surgery.save();
  await recordAudit(req, { action: 'surgery_request.status_changed', resourceType: 'surgery_request', resourceId: surgery.id });
  res.json({ surgeryRequest: surgery });
}));

router.post('/insurance-policies', authorize('admin', 'receptionist', 'billing_staff'), validate(z.object({ patientId: objectId, insurerName: z.string().trim().min(1).max(200), policyNumber: z.string().trim().min(1).max(100), coverage: z.record(z.string(), z.unknown()).optional() })), asyncHandler(async (req, res) => {
  const policy = await InsurancePolicy.create(req.body);
  await recordAudit(req, { action: 'insurance_policy.created', resourceType: 'insurance_policy', resourceId: policy.id });
  res.status(201).json({ policy });
}));
router.post('/claims', authorize('admin', 'billing_staff'), validate(z.object({ policyId: objectId, patientId: objectId, invoiceId: objectId.optional(), claimAmount: z.number().min(0).max(100000000), note: z.string().trim().max(2000).optional() })), asyncHandler(async (req, res) => {
  const claim = await InsuranceClaim.create({ ...req.body, createdBy: req.user.id });
  await recordAudit(req, { action: 'insurance_claim.created', resourceType: 'insurance_claim', resourceId: claim.id });
  res.status(201).json({ claim });
}));
router.get('/claims/:id', authorize('admin', 'billing_staff'), asyncHandler(async (req, res) => {
  assertObjectId(req.params.id, 'Claim ID');
  const claim = await InsuranceClaim.findById(req.params.id);
  if (!claim) throw new HttpError(404, 'Claim not found');
  res.json({ claim });
}));
router.patch('/claims/:id/status', authorize('admin', 'billing_staff'), validate(z.object({ status: z.enum(['draft', 'submitted', 'under_review', 'approved', 'rejected', 'partially_paid', 'paid', 'cancelled']), note: z.string().trim().max(2000).optional() })), asyncHandler(async (req, res) => {
  assertObjectId(req.params.id, 'Claim ID');
  const claim = await InsuranceClaim.findById(req.params.id);
  if (!claim) throw new HttpError(404, 'Claim not found');
  Object.assign(claim, req.body);
  if (req.body.status === 'submitted' && !claim.submittedAt) claim.submittedAt = new Date();
  if (['approved', 'rejected', 'paid', 'cancelled'].includes(req.body.status)) claim.resolvedAt = new Date();
  await claim.save();
  await recordAudit(req, { action: 'insurance_claim.status_changed', resourceType: 'insurance_claim', resourceId: claim.id });
  res.json({ claim });
}));

router.get('/blood-bank/stock', authorize('admin', 'nurse', 'doctor'), asyncHandler(async (req, res) => res.json({ items: await BloodUnit.find({ status: { $in: ['available', 'reserved'] } }).sort({ expiryDate: 1 }).limit(500) })));
router.post('/blood-units', authorize('admin', 'nurse'), validate(z.object({ bloodGroup: z.enum(['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']), unitNumber: z.string().trim().min(1).max(80), collectionDate: z.coerce.date(), expiryDate: z.coerce.date(), screened: z.boolean().optional(), donorReference: z.string().trim().max(120).optional() })), asyncHandler(async (req, res) => {
  if (req.body.expiryDate <= req.body.collectionDate) throw new HttpError(400, 'Expiry date must be after collection date');
  const unit = await BloodUnit.create(req.body);
  await recordAudit(req, { action: 'blood_unit.created', resourceType: 'blood_unit', resourceId: unit.id });
  res.status(201).json({ unit });
}));
router.post('/blood-requests', authorize('admin', 'doctor', 'nurse'), validate(z.object({ patientId: objectId, admissionId: objectId.optional(), bloodGroup: z.enum(['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']), unitsRequested: z.number().int().min(1).max(100) })), asyncHandler(async (req, res) => {
  const request = await BloodRequest.create({ ...req.body, requestedBy: req.user.id });
  await recordAudit(req, { action: 'blood_request.created', resourceType: 'blood_request', resourceId: request.id });
  res.status(201).json({ request });
}));
router.post('/blood-issues', authorize('admin', 'nurse'), validate(z.object({ requestId: objectId, unitIds: z.array(objectId).min(1) })), asyncHandler(async (req, res) => {
  const request = await BloodRequest.findById(req.body.requestId);
  if (!request) throw new HttpError(404, 'Blood request not found');
  if (req.body.unitIds.length !== request.unitsRequested) throw new HttpError(400, 'Issued unit count must match the requested quantity');
  const units = await BloodUnit.find({ _id: { $in: req.body.unitIds }, bloodGroup: request.bloodGroup, screened: true, status: 'available', expiryDate: { $gt: new Date() } });
  if (units.length !== req.body.unitIds.length) throw new HttpError(409, 'All units must be available, screened, unexpired units matching the requested blood group');
  await BloodUnit.updateMany({ _id: { $in: req.body.unitIds } }, { $set: { status: 'issued' } });
  request.status = 'issued';
  request.unitIds = req.body.unitIds;
  await request.save();
  await recordAudit(req, { action: 'blood_units.issued', resourceType: 'blood_request', resourceId: request.id, metadata: { unitIds: req.body.unitIds } });
  res.status(201).json({ request });
}));

export default router;
