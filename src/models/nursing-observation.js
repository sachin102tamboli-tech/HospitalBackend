import mongoose from 'mongoose';

const nursingObservationSchema = new mongoose.Schema(
  {
    admissionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Admission', required: true, index: true },
    patientId: { type: mongoose.Schema.Types.ObjectId, ref: 'Patient', required: true, index: true },
    observedAt: { type: Date, required: true, default: Date.now },
    vitals: {
      bloodPressure: { type: String, trim: true, maxlength: 40, default: '' },
      pulse: { type: String, trim: true, maxlength: 40, default: '' },
      temperature: { type: String, trim: true, maxlength: 40, default: '' },
      respiratoryRate: { type: String, trim: true, maxlength: 40, default: '' },
      oxygenSaturation: { type: String, trim: true, maxlength: 40, default: '' },
      weight: { type: String, trim: true, maxlength: 40, default: '' }
    },
    note: { type: String, trim: true, maxlength: 2000, default: '' },
    recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }
  },
  { timestamps: true }
);

export const NursingObservation = mongoose.model('NursingObservation', nursingObservationSchema);
