import mongoose from 'mongoose';

const ref = (model) => ({ type: mongoose.Schema.Types.ObjectId, ref: model });
const radiologyReportSchema = new mongoose.Schema({
  text: { type: String, trim: true, maxlength: 10000, default: '' },
  findings: { type: String, trim: true, maxlength: 5000, default: '' },
  impression: { type: String, trim: true, maxlength: 5000, default: '' },
  authorId: ref('User'),
  status: { type: String, enum: ['draft', 'final', 'verified'], default: 'draft' },
  version: { type: Number, default: 1 },
  verifiedBy: ref('User'),
  verifiedAt: { type: Date, default: null }
}, { timestamps: true });

export const ImagingOrder = mongoose.model('ImagingOrder', new mongoose.Schema({
  patientId: { ...ref('Patient'), required: true, index: true },
  visitId: { ...ref('Visit'), required: true, index: true },
  orderingDoctorId: { ...ref('Doctor'), required: true },
  modality: { type: String, enum: ['X-Ray', 'CT', 'MRI', 'Ultrasound'], required: true },
  bodyArea: { type: String, required: true, trim: true, maxlength: 120 },
  clinicalNote: { type: String, trim: true, maxlength: 2000, default: '' },
  priority: { type: String, enum: ['routine', 'urgent', 'critical'], default: 'routine' },
  status: { type: String, enum: ['ordered', 'scheduled', 'in_progress', 'completed', 'verified', 'cancelled'], default: 'ordered', index: true },
  scheduledAt: { type: Date, default: null },
  imageReferences: [{
    documentId: { ...ref('PatientDocument'), required: true },
    uploadedBy: ref('User'),
    uploadedAt: Date
  }],
  report: { type: radiologyReportSchema, default: null },
  reportHistory: { type: [radiologyReportSchema], default: [] }
}, { timestamps: true }));

export const EmergencyEncounter = mongoose.model('EmergencyEncounter', new mongoose.Schema({
  patientId: ref('Patient'),
  walkInName: { type: String, trim: true, maxlength: 120, default: '' },
  triagePriority: { type: String, enum: ['resuscitation', 'emergency', 'urgent', 'less_urgent', 'non_urgent'], required: true },
  triageRank: { type: Number, required: true, min: 1, max: 5 },
  initialObservations: { type: String, trim: true, maxlength: 5000, default: '' },
  status: { type: String, enum: ['waiting', 'triaged', 'in_care', 'admitted', 'discharged', 'transferred', 'cancelled'], default: 'waiting', index: true },
  visitId: ref('Visit'),
  createdBy: { ...ref('User'), required: true }
}, { timestamps: true }));

export const SurgeryRequest = mongoose.model('SurgeryRequest', new mongoose.Schema({
  patientId: { ...ref('Patient'), required: true },
  visitId: ref('Visit'),
  surgeonId: ref('Doctor'),
  procedureName: { type: String, required: true, trim: true, maxlength: 200 },
  preOperativeChecklist: { type: [String], default: [] },
  room: { type: String, trim: true, maxlength: 80, default: '' },
  team: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  scheduledAt: { type: Date, default: null },
  status: { type: String, enum: ['requested', 'approved', 'scheduled', 'in_progress', 'completed', 'cancelled'], default: 'requested', index: true },
  postOperativeNotes: { type: String, trim: true, maxlength: 5000, default: '' },
  createdBy: { ...ref('User'), required: true }
}, { timestamps: true }));

export const InsurancePolicy = mongoose.model('InsurancePolicy', new mongoose.Schema({
  patientId: { ...ref('Patient'), required: true, index: true },
  insurerName: { type: String, required: true, trim: true, maxlength: 200 },
  policyNumber: { type: String, required: true, trim: true, maxlength: 100 },
  coverage: { type: mongoose.Schema.Types.Mixed, default: {} },
  documents: [{
    documentId: { ...ref('PatientDocument'), required: true },
    documentType: { type: String, enum: ['policy', 'pre_authorization', 'other'], default: 'other' },
    linkedBy: ref('User'),
    linkedAt: Date
  }],
  isActive: { type: Boolean, default: true }
}, { timestamps: true }));

export const InsuranceClaim = mongoose.model('InsuranceClaim', new mongoose.Schema({
  policyId: { ...ref('InsurancePolicy'), required: true },
  patientId: { ...ref('Patient'), required: true },
  invoiceId: ref('Invoice'),
  claimAmount: { type: Number, required: true, min: 0 },
  status: { type: String, enum: ['draft', 'submitted', 'under_review', 'approved', 'rejected', 'partially_paid', 'paid', 'cancelled'], default: 'draft', index: true },
  submittedAt: { type: Date, default: null },
  resolvedAt: { type: Date, default: null },
  note: { type: String, trim: true, maxlength: 2000, default: '' },
  createdBy: { ...ref('User'), required: true }
}, { timestamps: true }));

export const BloodUnit = mongoose.model('BloodUnit', new mongoose.Schema({
  bloodGroup: { type: String, enum: ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'], required: true, index: true },
  unitNumber: { type: String, required: true, unique: true, trim: true, maxlength: 80 },
  collectionDate: { type: Date, required: true },
  expiryDate: { type: Date, required: true },
  screened: { type: Boolean, default: false },
  status: { type: String, enum: ['available', 'reserved', 'issued', 'expired', 'discarded', 'returned'], default: 'available', index: true },
  donorReference: { type: String, trim: true, maxlength: 120, default: '' }
}, { timestamps: true }));

export const BloodRequest = mongoose.model('BloodRequest', new mongoose.Schema({
  patientId: { ...ref('Patient'), required: true },
  admissionId: ref('Admission'),
  bloodGroup: { type: String, enum: ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'], required: true },
  unitsRequested: { type: Number, required: true, min: 1, max: 100 },
  status: { type: String, enum: ['requested', 'approved', 'issued', 'cancelled'], default: 'requested', index: true },
  unitIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'BloodUnit' }],
  requestedBy: { ...ref('User'), required: true }
}, { timestamps: true }));
