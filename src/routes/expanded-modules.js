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
import { Doctor } from '../models/doctor.js';
import { Patient } from '../models/patient.js';
import { Visit } from '../models/visit.js';
import { Invoice } from '../models/invoice.js';
import { Admission } from '../models/admission.js';
import { PatientDocument } from '../models/patient-document.js';
import { User } from '../models/user.js';
import { runTransaction } from '../utils/transactions.js';
import { TRIAGE_RANK, canTransitionExpandedWorkflow } from '../services/expanded-workflows.js';

const router = Router();
router.use(authenticate);
const objectId = z.string().regex(/^[a-f\d]{24}$/i);

async function requireVisitAccess(req, patientId, visitId, doctorId) {
  const [patient, visit, doctor] = await Promise.all([
    Patient.findOne({ _id: patientId, isActive: true }),
    Visit.findOne({ _id: visitId, patientId }),
    Doctor.findOne({ _id: doctorId, isActive: true })
  ]);
  if (!patient || !visit || !doctor || visit.doctorId.toString() !== doctor.id) {
    throw new HttpError(400, 'Select an active patient, visit, and doctor linked to that visit');
  }
  if (req.user.roles.includes('doctor') && !req.user.roles.includes('admin')) {
    const ownDoctor = await Doctor.findOne({ userId: req.user.id, isActive: true });
    if (!ownDoctor || ownDoctor.id !== doctor.id) {
      throw new HttpError(403, 'Doctors can only access their own visits');
    }
  }
  return { patient, visit, doctor };
}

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
  await requireVisitAccess(req, req.body.patientId, req.body.visitId, req.body.orderingDoctorId);
  const order = await ImagingOrder.create(req.body);
  await recordAudit(req, { action: 'imaging_order.created', resourceType: 'imaging_order', resourceId: order.id });
  res.status(201).json({ order });
}));
router.get('/imaging-orders', authorize('admin', 'doctor', 'nurse', 'radiology_technician', 'radiologist'), asyncHandler(async (req, res) => {
  const imagingStatuses = ['ordered', 'scheduled', 'in_progress', 'completed', 'verified', 'cancelled'];
  if (req.query.status !== undefined &&
      (typeof req.query.status !== 'string' || !imagingStatuses.includes(req.query.status))) {
    throw new HttpError(400, 'Invalid imaging order status');
  }
  const filter = req.query.status ? { status: req.query.status } : {};
  if (req.query.patientId) { assertObjectId(req.query.patientId, 'Patient ID'); filter.patientId = req.query.patientId; }
  if (req.user.roles.includes('doctor') && !req.user.roles.includes('admin')) {
    const doctor = await Doctor.findOne({ userId: req.user.id, isActive: true });
    if (!doctor) throw new HttpError(403, 'No doctor profile is linked to this account');
    filter.orderingDoctorId = doctor.id;
  }
  res.json({ items: await ImagingOrder.find(filter).sort({ createdAt: -1 }).limit(200) });
}));
router.patch('/imaging-orders/:id/status', authorize('admin', 'doctor', 'nurse', 'radiology_technician', 'radiologist'), validate(z.object({ status: z.enum(['ordered', 'scheduled', 'in_progress', 'completed', 'verified', 'cancelled']), scheduledAt: z.coerce.date().optional() })), asyncHandler(async (req, res) => {
  assertObjectId(req.params.id, 'Imaging order ID');
  const order = await ImagingOrder.findById(req.params.id);
  if (!order) throw new HttpError(404, 'Imaging order not found');
  if (!canTransitionExpandedWorkflow('imaging', order.status, req.body.status)) {
    throw new HttpError(409, `Cannot change imaging order from ${order.status} to ${req.body.status}`);
  }
  if (req.body.status === 'verified') {
    throw new HttpError(409, 'Use the imaging report verification workflow to verify an order');
  }
  if (req.user.roles.includes('doctor') && !req.user.roles.includes('admin')) {
    const doctor = await Doctor.findOne({ userId: req.user.id, isActive: true });
    if (!doctor || order.orderingDoctorId.toString() !== doctor.id) {
      throw new HttpError(403, 'Doctors can only update their own imaging orders');
    }
  }
  const updatedOrder = await ImagingOrder.findOneAndUpdate(
    { _id: order.id, status: order.status },
    { $set: req.body },
    { new: true, runValidators: true }
  );
  if (!updatedOrder) throw new HttpError(409, 'Imaging order changed concurrently; reload and retry');
  await recordAudit(req, { action: 'imaging_order.status_changed', resourceType: 'imaging_order', resourceId: order.id, metadata: { status: req.body.status } });
  res.json({ order: updatedOrder });
}));
router.post('/imaging-orders/:id/images', authorize('admin', 'nurse', 'doctor', 'radiology_technician'), validate(z.object({ documentId: objectId })), asyncHandler(async (req, res) => {
  assertObjectId(req.params.id, 'Imaging order ID');
  const order = await ImagingOrder.findById(req.params.id);
  if (!order) throw new HttpError(404, 'Imaging order not found');
  if (order.status === 'verified' || order.status === 'cancelled') throw new HttpError(409, 'Images cannot be added to verified or cancelled orders');
  const document = await PatientDocument.findOne({
    _id: req.body.documentId,
    patientId: order.patientId,
    contentType: { $in: ['image/jpeg', 'image/png', 'application/pdf'] }
  });
  if (!document) throw new HttpError(400, 'Select an uploaded image or PDF belonging to the imaging patient');
  if (order.imageReferences.some((reference) => reference.documentId.toString() === document.id)) {
    throw new HttpError(409, 'This document is already attached to the imaging order');
  }
  if (req.user.roles.includes('doctor') && !req.user.roles.includes('admin')) {
    const doctor = await Doctor.findOne({ userId: req.user.id, isActive: true });
    if (!doctor || order.orderingDoctorId.toString() !== doctor.id) {
      throw new HttpError(403, 'Doctors can only attach documents to their own imaging orders');
    }
  }
  const updatedOrder = await ImagingOrder.findOneAndUpdate(
    { _id: order.id, status: { $nin: ['verified', 'cancelled'] }, 'imageReferences.documentId': { $ne: document.id } },
    { $push: { imageReferences: { documentId: document.id, uploadedBy: req.user.id, uploadedAt: new Date() } } },
    { new: true, runValidators: true }
  );
  if (!updatedOrder) throw new HttpError(409, 'The order changed or document was attached concurrently; reload and retry');
  await recordAudit(req, { action: 'imaging_order.image_uploaded', resourceType: 'imaging_order', resourceId: order.id });
  res.status(201).json({ order: updatedOrder });
}));
router.post('/imaging-orders/:id/reports', authorize('admin', 'doctor', 'radiologist'), validate(z.object({ text: z.string().trim().max(10000).optional(), findings: z.string().trim().max(5000).optional(), impression: z.string().trim().max(5000).optional() }).refine((value) => Object.values(value).some(Boolean), 'Enter report text, findings, or impression')), asyncHandler(async (req, res) => {
  assertObjectId(req.params.id, 'Imaging order ID');
  const order = await ImagingOrder.findById(req.params.id);
  if (!order) throw new HttpError(404, 'Imaging order not found');
  if (order.status === 'verified' || order.status === 'cancelled') throw new HttpError(409, 'A verified or cancelled report cannot be changed');
  if (req.user.roles.includes('doctor') && !req.user.roles.includes('admin')) {
    const doctor = await Doctor.findOne({ userId: req.user.id, isActive: true });
    if (!doctor || order.orderingDoctorId.toString() !== doctor.id) throw new HttpError(403, 'Doctors can only report on their own imaging orders');
  }
  if (order.report) order.reportHistory.push(order.report.toObject());
  order.report = { ...req.body, authorId: req.user.id, status: 'draft', version: (order.report?.version ?? 0) + 1 };
  await order.save();
  await recordAudit(req, { action: 'imaging_report.created', resourceType: 'imaging_order', resourceId: order.id });
  res.status(201).json({ order });
}));
router.post('/imaging-reports/:id/verify', authorize('admin', 'radiologist'), asyncHandler(async (req, res) => {
  assertObjectId(req.params.id, 'Imaging order ID');
  const order = await ImagingOrder.findById(req.params.id);
  if (!order) throw new HttpError(404, 'Imaging order not found');
  if (order.status !== 'completed' || !order.report || order.report.status !== 'draft') throw new HttpError(409, 'Only a completed order with a draft report can be verified');
  order.report.status = 'verified';
  order.report.verifiedBy = req.user.id;
  order.report.verifiedAt = new Date();
  order.status = 'verified';
  await order.save();
  await recordAudit(req, { action: 'imaging_report.verified', resourceType: 'imaging_order', resourceId: order.id });
  res.json({ order });
}));

router.post('/ultrasound-orders', authorize('admin', 'doctor'), validate(imagingSchema.omit({ modality: true })), asyncHandler(async (req, res) => {
  await requireVisitAccess(req, req.body.patientId, req.body.visitId, req.body.orderingDoctorId);
  const order = await ImagingOrder.create({ ...req.body, modality: 'Ultrasound' });
  await recordAudit(req, { action: 'ultrasound_order.created', resourceType: 'imaging_order', resourceId: order.id });
  res.status(201).json({ order });
}));
router.get('/ultrasound-orders', authorize('admin', 'doctor', 'nurse', 'radiology_technician', 'radiologist'), asyncHandler(async (req, res) => {
  const filter = { modality: 'Ultrasound' };
  if (req.user.roles.includes('doctor') && !req.user.roles.includes('admin')) {
    const doctor = await Doctor.findOne({ userId: req.user.id, isActive: true });
    if (!doctor) throw new HttpError(403, 'No doctor profile is linked to this account');
    filter.orderingDoctorId = doctor.id;
  }
  res.json({ items: await ImagingOrder.find(filter).sort({ createdAt: -1 }).limit(200) });
}));

const emergencySchema = z.object({
  patientId: objectId.optional(),
  walkInName: z.string().trim().max(120).optional(),
  triagePriority: z.enum(['resuscitation', 'emergency', 'urgent', 'less_urgent', 'non_urgent']),
  initialObservations: z.string().trim().max(5000).optional(),
  visitId: objectId.optional()
}).refine((value) => Boolean(value.patientId) !== Boolean(value.walkInName), 'Provide either an existing patient or a walk-in name');

router.post('/emergency-encounters', authorize('admin', 'doctor', 'nurse', 'receptionist'), validate(emergencySchema), asyncHandler(async (req, res) => {
  if (req.body.patientId) {
    const patient = await Patient.findOne({ _id: req.body.patientId, isActive: true });
    if (!patient) throw new HttpError(400, 'An active patient is required');
  }
  if (req.body.visitId) {
    const visit = await Visit.findOne({ _id: req.body.visitId, patientId: req.body.patientId });
    if (!visit) throw new HttpError(400, 'The linked visit must belong to the selected patient');
  }
  const encounter = await EmergencyEncounter.create({
    ...req.body,
    triageRank: TRIAGE_RANK[req.body.triagePriority],
    createdBy: req.user.id
  });
  await recordAudit(req, { action: 'emergency_encounter.created', resourceType: 'emergency_encounter', resourceId: encounter.id });
  res.status(201).json({ encounter });
}));
router.get('/emergency-queue', authorize('admin', 'doctor', 'nurse', 'receptionist'), asyncHandler(async (req, res) => {
  res.json({ items: await EmergencyEncounter.find({ status: { $nin: ['discharged', 'transferred', 'cancelled'] } }).sort({ triageRank: 1, createdAt: 1 }).limit(200) });
}));
router.patch('/emergency-encounters/:id/status', authorize('admin', 'doctor', 'nurse'), validate(z.object({ status: z.enum(['waiting', 'triaged', 'in_care', 'admitted', 'discharged', 'transferred', 'cancelled']), initialObservations: z.string().trim().max(5000).optional() })), asyncHandler(async (req, res) => {
  assertObjectId(req.params.id, 'Emergency encounter ID');
  const encounter = await EmergencyEncounter.findById(req.params.id);
  if (!encounter) throw new HttpError(404, 'Emergency encounter not found');
  if (!canTransitionExpandedWorkflow('emergency', encounter.status, req.body.status)) {
    throw new HttpError(409, `Cannot change emergency encounter from ${encounter.status} to ${req.body.status}`);
  }
  const updatedEncounter = await EmergencyEncounter.findOneAndUpdate(
    { _id: encounter.id, status: encounter.status },
    { $set: req.body },
    { new: true, runValidators: true }
  );
  if (!updatedEncounter) throw new HttpError(409, 'Emergency encounter changed concurrently; reload and retry');
  await recordAudit(req, { action: 'emergency_encounter.status_changed', resourceType: 'emergency_encounter', resourceId: encounter.id });
  res.json({ encounter: updatedEncounter });
}));

router.post('/surgery-requests', authorize('admin', 'doctor'), validate(z.object({ patientId: objectId, visitId: objectId.optional(), surgeonId: objectId.optional(), procedureName: z.string().trim().min(1).max(200), preOperativeChecklist: z.array(z.string().trim().max(200)).optional(), room: z.string().trim().max(80).optional(), team: z.array(objectId).optional(), scheduledAt: z.coerce.date().optional() })), asyncHandler(async (req, res) => {
  const patient = await Patient.findOne({ _id: req.body.patientId, isActive: true });
  if (!patient) throw new HttpError(400, 'An active patient is required');
  if (req.body.visitId) {
    const visit = await Visit.findOne({ _id: req.body.visitId, patientId: patient.id });
    if (!visit) throw new HttpError(400, 'The linked visit must belong to this patient');
  }
  if (req.body.surgeonId) {
    const surgeon = await Doctor.findOne({ _id: req.body.surgeonId, isActive: true });
    if (!surgeon) throw new HttpError(400, 'An active surgeon profile is required');
    if (req.user.roles.includes('doctor') && !req.user.roles.includes('admin')) {
      const ownDoctor = await Doctor.findOne({ userId: req.user.id, isActive: true });
      if (!ownDoctor || ownDoctor.id !== surgeon.id) throw new HttpError(403, 'Doctors can only create requests under their own profile');
    }
  }
  if (req.body.team?.length) {
    if (new Set(req.body.team).size !== req.body.team.length) throw new HttpError(400, 'Operation team members must be unique');
    const teamMembers = await User.find({
      _id: { $in: req.body.team },
      isActive: true,
      roles: { $in: ['doctor', 'nurse', 'ot_staff'] }
    }).select('_id');
    if (teamMembers.length !== req.body.team.length) {
      throw new HttpError(400, 'Every operation team member must be an active doctor, nurse, or OT staff member');
    }
  }
  const surgery = await SurgeryRequest.create({ ...req.body, createdBy: req.user.id });
  await recordAudit(req, { action: 'surgery_request.created', resourceType: 'surgery_request', resourceId: surgery.id });
  res.status(201).json({ surgeryRequest: surgery });
}));
router.get('/ot/schedule', authorize('admin', 'doctor', 'nurse', 'ot_staff'), asyncHandler(async (req, res) => res.json({ items: await SurgeryRequest.find({ status: { $ne: 'cancelled' } }).sort({ scheduledAt: 1 }).limit(200) })));
router.patch('/surgery-requests/:id/status', authorize('admin', 'doctor', 'nurse', 'ot_staff'), validate(z.object({ status: z.enum(['requested', 'approved', 'scheduled', 'in_progress', 'completed', 'cancelled']), postOperativeNotes: z.string().trim().max(5000).optional(), scheduledAt: z.coerce.date().optional(), room: z.string().trim().max(80).optional() })), asyncHandler(async (req, res) => {
  assertObjectId(req.params.id, 'Surgery request ID');
  const surgery = await SurgeryRequest.findById(req.params.id);
  if (!surgery) throw new HttpError(404, 'Surgery request not found');
  if (!canTransitionExpandedWorkflow('surgery', surgery.status, req.body.status)) {
    throw new HttpError(409, `Cannot change surgery request from ${surgery.status} to ${req.body.status}`);
  }
  const updatedSurgery = await SurgeryRequest.findOneAndUpdate(
    { _id: surgery.id, status: surgery.status },
    { $set: req.body },
    { new: true, runValidators: true }
  );
  if (!updatedSurgery) throw new HttpError(409, 'Surgery request changed concurrently; reload and retry');
  await recordAudit(req, { action: 'surgery_request.status_changed', resourceType: 'surgery_request', resourceId: surgery.id });
  res.json({ surgeryRequest: updatedSurgery });
}));

router.post('/insurance-policies', authorize('admin', 'receptionist', 'billing_staff'), validate(z.object({ patientId: objectId, insurerName: z.string().trim().min(1).max(200), policyNumber: z.string().trim().min(1).max(100), coverage: z.record(z.string(), z.unknown()).optional() })), asyncHandler(async (req, res) => {
  if (!await Patient.exists({ _id: req.body.patientId, isActive: true })) throw new HttpError(400, 'An active patient is required');
  const policy = await InsurancePolicy.create(req.body);
  await recordAudit(req, { action: 'insurance_policy.created', resourceType: 'insurance_policy', resourceId: policy.id });
  res.status(201).json({ policy });
}));
router.get('/insurance-policies', authorize('admin', 'billing_staff'), asyncHandler(async (req, res) => {
  const filter = { isActive: true };
  if (req.query.patientId) {
    assertObjectId(req.query.patientId, 'Patient ID');
    filter.patientId = req.query.patientId;
  }
  res.json({ items: await InsurancePolicy.find(filter).sort({ createdAt: -1 }).limit(200) });
}));
router.post('/insurance-policies/:id/documents', authorize('admin', 'billing_staff'), validate(z.object({
  documentId: objectId,
  documentType: z.enum(['policy', 'pre_authorization', 'other']).default('other')
})), asyncHandler(async (req, res) => {
  assertObjectId(req.params.id, 'Insurance policy ID');
  const policy = await InsurancePolicy.findOne({ _id: req.params.id, isActive: true });
  if (!policy) throw new HttpError(404, 'Insurance policy not found');
  const document = await PatientDocument.findOne({
    _id: req.body.documentId,
    patientId: policy.patientId,
    contentType: { $in: ['application/pdf', 'image/jpeg', 'image/png'] }
  });
  if (!document) throw new HttpError(400, 'Select an uploaded document belonging to the policy patient');
  if (policy.documents.some((item) => item.documentId.toString() === document.id)) {
    throw new HttpError(409, 'This document is already linked to the insurance policy');
  }
  policy.documents.push({ documentId: document.id, documentType: req.body.documentType, linkedBy: req.user.id, linkedAt: new Date() });
  await policy.save();
  await recordAudit(req, { action: 'insurance_policy.document_linked', resourceType: 'insurance_policy', resourceId: policy.id });
  res.status(201).json({ policy });
}));
router.post('/claims', authorize('admin', 'billing_staff'), validate(z.object({ policyId: objectId, patientId: objectId, invoiceId: objectId.optional(), claimAmount: z.number().min(0).max(100000000), note: z.string().trim().max(2000).optional() })), asyncHandler(async (req, res) => {
  const policy = await InsurancePolicy.findOne({ _id: req.body.policyId, patientId: req.body.patientId, isActive: true });
  if (!policy) throw new HttpError(400, 'An active insurance policy for this patient is required');
  if (!await Patient.exists({ _id: req.body.patientId, isActive: true })) throw new HttpError(400, 'An active patient is required');
  if (req.body.invoiceId) {
    const invoice = await Invoice.findOne({ _id: req.body.invoiceId, patientId: req.body.patientId });
    if (!invoice) throw new HttpError(400, 'The linked invoice must belong to this patient');
    if (req.body.claimAmount > invoice.total) throw new HttpError(400, 'Claim amount cannot exceed the invoice total');
  }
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
router.get('/claims', authorize('admin', 'billing_staff'), asyncHandler(async (req, res) => {
  const filter = {};
  const claimStatuses = ['draft', 'submitted', 'under_review', 'approved', 'rejected', 'partially_paid', 'paid', 'cancelled'];
  if (req.query.status !== undefined) {
    if (typeof req.query.status !== 'string' || !claimStatuses.includes(req.query.status)) {
      throw new HttpError(400, 'Invalid insurance claim status');
    }
    filter.status = req.query.status;
  }
  if (req.query.patientId) { assertObjectId(req.query.patientId, 'Patient ID'); filter.patientId = req.query.patientId; }
  res.json({ items: await InsuranceClaim.find(filter).sort({ createdAt: -1 }).limit(200) });
}));
router.patch('/claims/:id/status', authorize('admin', 'billing_staff'), validate(z.object({ status: z.enum(['draft', 'submitted', 'under_review', 'approved', 'rejected', 'partially_paid', 'paid', 'cancelled']), note: z.string().trim().max(2000).optional() })), asyncHandler(async (req, res) => {
  assertObjectId(req.params.id, 'Claim ID');
  const claim = await InsuranceClaim.findById(req.params.id);
  if (!claim) throw new HttpError(404, 'Claim not found');
  if (!canTransitionExpandedWorkflow('insuranceClaim', claim.status, req.body.status)) {
    throw new HttpError(409, `Cannot change claim from ${claim.status} to ${req.body.status}`);
  }
  const update = { ...req.body };
  if (req.body.status === 'submitted' && !claim.submittedAt) update.submittedAt = new Date();
  if (['approved', 'rejected', 'paid', 'cancelled'].includes(req.body.status)) update.resolvedAt = new Date();
  const updatedClaim = await InsuranceClaim.findOneAndUpdate(
    { _id: claim.id, status: claim.status },
    { $set: update },
    { new: true, runValidators: true }
  );
  if (!updatedClaim) throw new HttpError(409, 'Claim changed concurrently; reload and retry');
  await recordAudit(req, { action: 'insurance_claim.status_changed', resourceType: 'insurance_claim', resourceId: claim.id });
  res.json({ claim: updatedClaim });
}));

router.get('/blood-bank/stock', authorize('admin', 'nurse', 'doctor', 'blood_bank_staff'), asyncHandler(async (req, res) => res.json({ items: await BloodUnit.find({ status: { $in: ['available', 'reserved'] } }).sort({ expiryDate: 1 }).limit(500) })));
router.get('/blood-bank/units', authorize('admin', 'nurse', 'doctor', 'blood_bank_staff'), asyncHandler(async (req, res) => {
  const statuses = ['available', 'reserved', 'issued', 'returned', 'expired', 'discarded'];
  const filter = {};
  if (req.query.status !== undefined) {
    if (typeof req.query.status !== 'string' || !statuses.includes(req.query.status)) {
      throw new HttpError(400, 'Invalid blood unit status');
    }
    filter.status = req.query.status;
  } else {
    filter.status = { $in: ['available', 'reserved', 'issued', 'returned'] };
  }
  res.json({ items: await BloodUnit.find(filter).sort({ expiryDate: 1 }).limit(500) });
}));
router.post('/blood-units', authorize('admin', 'nurse', 'blood_bank_staff'), validate(z.object({ bloodGroup: z.enum(['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']), unitNumber: z.string().trim().min(1).max(80), collectionDate: z.coerce.date(), expiryDate: z.coerce.date(), screened: z.boolean().optional(), donorReference: z.string().trim().max(120).optional() })), asyncHandler(async (req, res) => {
  if (req.body.expiryDate <= req.body.collectionDate) throw new HttpError(400, 'Expiry date must be after collection date');
  const unit = await BloodUnit.create(req.body);
  await recordAudit(req, { action: 'blood_unit.created', resourceType: 'blood_unit', resourceId: unit.id });
  res.status(201).json({ unit });
}));
router.post('/blood-requests', authorize('admin', 'doctor', 'nurse', 'blood_bank_staff'), validate(z.object({ patientId: objectId, admissionId: objectId.optional(), bloodGroup: z.enum(['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']), unitsRequested: z.number().int().min(1).max(100) })), asyncHandler(async (req, res) => {
  if (!await Patient.exists({ _id: req.body.patientId, isActive: true })) throw new HttpError(400, 'An active patient is required');
  if (req.body.admissionId) {
    if (!await Admission.exists({ _id: req.body.admissionId, patientId: req.body.patientId, status: 'admitted' })) {
      throw new HttpError(400, 'The linked admission must be active and belong to this patient');
    }
  }
  const request = await BloodRequest.create({ ...req.body, requestedBy: req.user.id });
  await recordAudit(req, { action: 'blood_request.created', resourceType: 'blood_request', resourceId: request.id });
  res.status(201).json({ request });
}));
router.patch('/blood-requests/:id/status', authorize('admin', 'doctor', 'nurse', 'blood_bank_staff'), validate(z.object({ status: z.enum(['approved', 'cancelled']) })), asyncHandler(async (req, res) => {
  assertObjectId(req.params.id, 'Blood request ID');
  const request = await BloodRequest.findById(req.params.id);
  if (!request) throw new HttpError(404, 'Blood request not found');
  if (request.status !== 'requested' || !['approved', 'cancelled'].includes(req.body.status)) {
    throw new HttpError(409, `Cannot change blood request from ${request.status} to ${req.body.status}`);
  }
  const updatedRequest = await BloodRequest.findOneAndUpdate(
    { _id: request.id, status: 'requested' },
    { $set: { status: req.body.status } },
    { new: true, runValidators: true }
  );
  if (!updatedRequest) throw new HttpError(409, 'Blood request changed concurrently; reload and retry');
  await recordAudit(req, { action: `blood_request.${req.body.status}`, resourceType: 'blood_request', resourceId: updatedRequest.id });
  res.json({ request: updatedRequest });
}));
router.get('/blood-requests', authorize('admin', 'doctor', 'nurse', 'blood_bank_staff'), asyncHandler(async (req, res) => {
  const filter = {};
  const statuses = ['requested', 'approved', 'issued', 'cancelled'];
  if (req.query.status !== undefined) {
    if (typeof req.query.status !== 'string' || !statuses.includes(req.query.status)) {
      throw new HttpError(400, 'Invalid blood request status');
    }
    filter.status = req.query.status;
  }
  if (req.query.patientId) {
    assertObjectId(req.query.patientId, 'Patient ID');
    filter.patientId = req.query.patientId;
  }
  res.json({ items: await BloodRequest.find(filter).sort({ createdAt: -1 }).limit(200) });
}));
router.post('/blood-issues', authorize('admin', 'nurse', 'blood_bank_staff'), validate(z.object({
  requestId: objectId,
  unitIds: z.array(objectId).min(1).max(100).refine((ids) => new Set(ids).size === ids.length, 'Blood unit IDs must be unique')
})), asyncHandler(async (req, res) => {
  const request = await runTransaction(async (session) => {
    const request = await BloodRequest.findById(req.body.requestId).session(session);
    if (!request) throw new HttpError(404, 'Blood request not found');
    if (request.status !== 'approved') throw new HttpError(409, 'Only an approved blood request can be issued');
    if (req.body.unitIds.length !== request.unitsRequested) throw new HttpError(400, 'Issued unit count must match the requested quantity');
    const units = await BloodUnit.find({
      _id: { $in: req.body.unitIds },
      bloodGroup: request.bloodGroup,
      screened: true,
      status: 'available',
      expiryDate: { $gt: new Date() }
    }).session(session);
    if (units.length !== req.body.unitIds.length) {
      throw new HttpError(409, 'All units must be available, screened, unexpired units matching the requested blood group');
    }
    for (const unitId of req.body.unitIds) {
      const result = await BloodUnit.updateOne(
        { _id: unitId, status: 'available', screened: true, expiryDate: { $gt: new Date() } },
        { $set: { status: 'issued' } },
        { session }
      );
      if (result.modifiedCount !== 1) throw new HttpError(409, 'A blood unit is no longer available');
    }
    request.status = 'issued';
    request.unitIds = req.body.unitIds;
    await request.save({ session });
    return request;
  });
  await recordAudit(req, { action: 'blood_units.issued', resourceType: 'blood_request', resourceId: request.id, metadata: { unitIds: req.body.unitIds } });
  res.status(201).json({ request });
}));
router.post('/blood-returns', authorize('admin', 'nurse', 'blood_bank_staff'), validate(z.object({ unitId: objectId, reason: z.string().trim().min(1).max(500) })), asyncHandler(async (req, res) => {
  const unit = await BloodUnit.findOneAndUpdate(
    { _id: req.body.unitId, status: 'issued' },
    { $set: { status: 'returned' } },
    { new: true }
  );
  if (!unit) throw new HttpError(409, 'Only an issued blood unit can be returned');
  await recordAudit(req, { action: 'blood_unit.returned', resourceType: 'blood_unit', resourceId: unit.id, metadata: { reason: req.body.reason } });
  res.json({ unit });
}));

export default router;
