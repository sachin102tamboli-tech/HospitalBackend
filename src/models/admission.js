import mongoose from 'mongoose';

const admissionSchema = new mongoose.Schema(
  {
    admissionNumber: { type: String, required: true, unique: true, index: true },
    patientId: { type: mongoose.Schema.Types.ObjectId, ref: 'Patient', required: true, index: true },
    attendingDoctorId: { type: mongoose.Schema.Types.ObjectId, ref: 'Doctor', required: true },
    bedId: { type: mongoose.Schema.Types.ObjectId, ref: 'Bed', required: true, index: true },
    transferHistory: [{
      fromBedId: { type: mongoose.Schema.Types.ObjectId, ref: 'Bed', required: true },
      toBedId: { type: mongoose.Schema.Types.ObjectId, ref: 'Bed', required: true },
      reason: { type: String, required: true, trim: true, maxlength: 500 },
      transferredAt: { type: Date, required: true, default: Date.now },
      transferredBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }
    }],
    reason: { type: String, required: true, trim: true, minlength: 2, maxlength: 1000 },
    admittedAt: { type: Date, required: true, default: Date.now },
    status: { type: String, enum: ['admitted', 'discharged'], default: 'admitted', index: true },
    dischargeSummary: { type: String, trim: true, maxlength: 3000, default: '' },
    dischargedAt: { type: Date, default: null },
    dischargedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    admittedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }
  },
  { timestamps: true }
);

admissionSchema.index({ patientId: 1, status: 1 });

export const Admission = mongoose.model('Admission', admissionSchema);
