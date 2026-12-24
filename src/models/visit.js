import mongoose from 'mongoose';

const visitSchema = new mongoose.Schema(
  {
    patientId: { type: mongoose.Schema.Types.ObjectId, ref: 'Patient', required: true, index: true },
    doctorId: { type: mongoose.Schema.Types.ObjectId, ref: 'Doctor', required: true, index: true },
    appointmentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Appointment', default: null },
    status: { type: String, enum: ['open', 'completed'], default: 'open', index: true },
    visitDate: { type: Date, default: Date.now, required: true },
    chiefComplaint: { type: String, trim: true, maxlength: 2000, default: '' },
    symptoms: { type: String, trim: true, maxlength: 3000, default: '' },
    medicalHistorySummary: { type: String, trim: true, maxlength: 3000, default: '' },
    vitals: {
      bloodPressure: { type: String, trim: true, maxlength: 40, default: '' },
      pulse: { type: String, trim: true, maxlength: 40, default: '' },
      temperature: { type: String, trim: true, maxlength: 40, default: '' },
      respiratoryRate: { type: String, trim: true, maxlength: 40, default: '' },
      oxygenSaturation: { type: String, trim: true, maxlength: 40, default: '' },
      weight: { type: String, trim: true, maxlength: 40, default: '' }
    },
    findings: { type: String, trim: true, maxlength: 5000, default: '' },
    diagnosis: { type: String, trim: true, maxlength: 2000, required: true },
    diagnosisStatus: { type: String, enum: ['provisional', 'final'], default: 'provisional' },
    treatmentPlan: { type: String, trim: true, maxlength: 5000, default: '' },
    followUpDate: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    completedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }
  },
  { timestamps: true }
);

visitSchema.index({ patientId: 1, visitDate: -1 });

export const Visit = mongoose.model('Visit', visitSchema);
