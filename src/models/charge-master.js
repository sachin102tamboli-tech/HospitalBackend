import mongoose from 'mongoose';

export const IPD_CHARGE_CATEGORIES = [
  'room_rent',
  'nursing',
  'doctor_visit',
  'procedure',
  'diagnostic',
  'medicine',
  'consumable',
  'other'
];

const chargeMasterSchema = new mongoose.Schema(
  {
    code: { type: String, required: true, uppercase: true, trim: true, maxlength: 30, unique: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    category: { type: String, enum: IPD_CHARGE_CATEGORIES, required: true, index: true },
    unit: { type: String, required: true, trim: true, maxlength: 40 },
    unitPrice: { type: Number, required: true, min: 0, max: 100000000 },
    isActive: { type: Boolean, default: true, index: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }
  },
  { timestamps: true }
);

export const ChargeMaster = mongoose.model('ChargeMaster', chargeMasterSchema);
