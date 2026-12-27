import mongoose from 'mongoose';

const labOrderSchema = new mongoose.Schema(
  {
    patientId: { type: mongoose.Schema.Types.ObjectId, ref: 'Patient', required: true, index: true },
    visitId: { type: mongoose.Schema.Types.ObjectId, ref: 'Visit', default: null },
    appointmentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Appointment', default: null },
    labTestId: { type: mongoose.Schema.Types.ObjectId, ref: 'LabTest', default: null },
    orderedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    testName: { type: String, required: true, trim: true, minlength: 2, maxlength: 120 },
    specimen: { type: String, trim: true, maxlength: 120, default: '' },
    priority: { type: String, enum: ['routine', 'urgent'], default: 'routine' },
    status: { type: String, enum: ['ordered', 'collected', 'processing', 'completed', 'verified', 'cancelled'], default: 'ordered', index: true },
    notes: { type: String, trim: true, maxlength: 2000, default: '' },
    result: { type: String, trim: true, maxlength: 5000, default: '' },
    resultUnits: { type: String, trim: true, maxlength: 80, default: '' },
    referenceRange: { type: String, trim: true, maxlength: 200, default: '' },
    collectedAt: { type: Date, default: null },
    processedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    verifiedAt: { type: Date, default: null },
    verifiedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }
  },
  { timestamps: true }
);

labOrderSchema.index({ patientId: 1, createdAt: -1 });

export const LabOrder = mongoose.model('LabOrder', labOrderSchema);
