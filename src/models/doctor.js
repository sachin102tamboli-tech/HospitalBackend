import mongoose from 'mongoose';

const doctorSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    departmentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Department', default: null },
    specialty: { type: String, trim: true, maxlength: 120, default: '' },
    qualifications: { type: [String], default: [] },
    experience: { type: Number, min: 0, max: 80, default: 0 },
    profileImage: { type: String, trim: true, maxlength: 2048, default: '' },
    consultationFee: { type: Number, min: 0, default: 0 },
    isActive: { type: Boolean, default: true }
  },
  { timestamps: true }
);

export const Doctor = mongoose.model('Doctor', doctorSchema);
