import mongoose from 'mongoose';

const prescriptionItemSchema = new mongoose.Schema(
  {
    medicineId: { type: mongoose.Schema.Types.ObjectId, ref: 'Medicine', required: true },
    medicineName: { type: String, required: true, trim: true, maxlength: 120 },
    strength: { type: String, required: true, trim: true, maxlength: 80 },
    formulation: { type: String, required: true, trim: true, maxlength: 80 },
    dose: { type: String, required: true, trim: true, maxlength: 120 },
    route: { type: String, required: true, trim: true, maxlength: 80 },
    frequency: { type: String, required: true, trim: true, maxlength: 120 },
    duration: { type: String, required: true, trim: true, maxlength: 120 },
    quantity: { type: Number, min: 1, max: 10000, required: true },
    instructions: { type: String, trim: true, maxlength: 1000, default: '' }
  },
  { _id: true }
);

const prescriptionSchema = new mongoose.Schema(
  {
    patientId: { type: mongoose.Schema.Types.ObjectId, ref: 'Patient', required: true, index: true },
    visitId: { type: mongoose.Schema.Types.ObjectId, ref: 'Visit', required: true, index: true },
    doctorId: { type: mongoose.Schema.Types.ObjectId, ref: 'Doctor', required: true },
    version: { type: Number, min: 1, required: true },
    status: { type: String, enum: ['draft', 'finalized', 'partially_dispensed', 'dispensed', 'superseded', 'cancelled'], default: 'draft', index: true },
    items: { type: [prescriptionItemSchema], required: true, validate: (items) => items.length > 0 },
    clinicalNotes: { type: String, trim: true, maxlength: 2000, default: '' },
    finalizedAt: { type: Date, default: null },
    finalizedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    amendmentReason: { type: String, trim: true, maxlength: 1000, default: '' },
    cancellationReason: { type: String, trim: true, maxlength: 1000, default: '' },
    amendedFromId: { type: mongoose.Schema.Types.ObjectId, ref: 'Prescription', default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }
  },
  { timestamps: true }
);

prescriptionSchema.index({ visitId: 1, version: 1 }, { unique: true });

export const Prescription = mongoose.model('Prescription', prescriptionSchema);
