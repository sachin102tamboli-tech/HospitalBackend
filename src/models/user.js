import mongoose from 'mongoose';

export const USER_ROLES = [
  'admin',
  'doctor',
  'receptionist',
  'nurse',
  'lab_technician',
  'pharmacist',
  'billing_staff',
  'patient',
  'radiology_technician',
  'radiologist',
  'ot_staff',
  'blood_bank_staff'
];

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true, select: false },
    roles: {
      type: [{ type: String, enum: USER_ROLES }],
      required: true,
      validate: [(roles) => roles.length > 0, 'At least one role is required']
    },
    departmentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Department', default: null },
    isActive: { type: Boolean, default: true },
    tokenVersion: { type: Number, default: 0, select: false },
    passwordResetCodeHash: { type: String, default: undefined, select: false },
    passwordResetExpiresAt: { type: Date, default: undefined, select: false },
    passwordResetAttempts: { type: Number, default: 0, select: false }
  },
  { timestamps: true }
);

export const User = mongoose.model('User', userSchema);
