import mongoose from 'mongoose';

export const BED_UNIT_TYPES = [
  'general',
  'semi_private',
  'private',
  'icu',
  'ccu',
  'nicu',
  'picu',
  'isolation',
  'emergency'
];

export const BED_ROOM_TYPES = ['shared', 'private', 'deluxe', 'suite', 'critical_care'];

const bedSchema = new mongoose.Schema(
  {
    ward: { type: String, required: true, trim: true, maxlength: 80 },
    room: { type: String, trim: true, maxlength: 30, default: '' },
    bedNumber: { type: String, required: true, trim: true, maxlength: 30 },
    unitType: { type: String, enum: BED_UNIT_TYPES, default: 'general', index: true },
    roomType: { type: String, enum: BED_ROOM_TYPES, default: 'shared' },
    dailyRate: { type: Number, min: 0, max: 100000000, default: 0 },
    amenities: { type: [{ type: String, trim: true, maxlength: 80 }], default: [] },
    isActive: { type: Boolean, default: true },
    isOccupied: { type: Boolean, default: false, index: true },
    currentAdmissionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Admission', default: null }
  },
  { timestamps: true }
);

bedSchema.index({ ward: 1, room: 1, bedNumber: 1 }, { unique: true });

export const Bed = mongoose.model('Bed', bedSchema);
