import mongoose from 'mongoose';

const labTestSchema = new mongoose.Schema(
  {
    code: { type: String, required: true, uppercase: true, trim: true, maxlength: 30, unique: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    specimen: { type: String, trim: true, maxlength: 120, default: '' },
    units: { type: String, trim: true, maxlength: 80, default: '' },
    referenceRange: { type: String, trim: true, maxlength: 200, default: '' },
    price: { type: Number, min: 0, default: 0 },
    isActive: { type: Boolean, default: true, index: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }
  },
  { timestamps: true }
);

export const LabTest = mongoose.model('LabTest', labTestSchema);
