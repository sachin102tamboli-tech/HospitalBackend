import mongoose from 'mongoose';

const bedSchema = new mongoose.Schema(
  {
    ward: { type: String, required: true, trim: true, maxlength: 80 },
    room: { type: String, trim: true, maxlength: 30, default: '' },
    bedNumber: { type: String, required: true, trim: true, maxlength: 30 },
    isActive: { type: Boolean, default: true },
    isOccupied: { type: Boolean, default: false, index: true },
    currentAdmissionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Admission', default: null }
  },
  { timestamps: true }
);

bedSchema.index({ ward: 1, room: 1, bedNumber: 1 }, { unique: true });

export const Bed = mongoose.model('Bed', bedSchema);
