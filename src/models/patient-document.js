import mongoose from 'mongoose';

const patientDocumentSchema = new mongoose.Schema(
  {
    patientId: { type: mongoose.Schema.Types.ObjectId, ref: 'Patient', required: true, index: true },
    fileId: { type: mongoose.Schema.Types.ObjectId, required: true, unique: true },
    originalName: { type: String, required: true, trim: true, maxlength: 180 },
    contentType: { type: String, enum: ['application/pdf', 'image/jpeg', 'image/png'], required: true },
    size: { type: Number, min: 1, required: true },
    description: { type: String, trim: true, maxlength: 500, default: '' },
    uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }
  },
  { timestamps: true }
);

export const PatientDocument = mongoose.model('PatientDocument', patientDocumentSchema);
