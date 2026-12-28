import mongoose from 'mongoose';
import { randomUUID } from 'node:crypto';

const patientSchema = new mongoose.Schema(
  {
    patientNumber: {
      type: String,
      required: true,
      unique: true,
      default: () => `PAT-${randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase()}`
    },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    dateOfBirth: { type: Date, default: null },
    gender: { type: String, enum: ['female', 'male', 'other', 'unspecified'], default: 'unspecified' },
    mobile: { type: String, trim: true, maxlength: 30, default: '' },
    email: { type: String, lowercase: true, trim: true, default: '' },
    address: { type: String, trim: true, maxlength: 500, default: '' },
    emergencyContact: {
      name: { type: String, trim: true, maxlength: 120, default: '' },
      mobile: { type: String, trim: true, maxlength: 30, default: '' },
      relationship: { type: String, trim: true, maxlength: 80, default: '' }
    },
    allergies: { type: [String], default: [] },
    medicalHistory: { type: [String], default: [] },
    isActive: { type: Boolean, default: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', unique: true, sparse: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }
  },
  { timestamps: true }
);

patientSchema.index({ name: 'text', patientNumber: 'text', mobile: 'text' });
patientSchema.index({ mobile: 1 });

export const Patient = mongoose.model('Patient', patientSchema);
