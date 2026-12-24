import mongoose from 'mongoose';

const medicineStrengthSchema = new mongoose.Schema(
  {
    strength: { type: String, required: true, trim: true, maxlength: 80 },
    formulation: { type: String, required: true, trim: true, maxlength: 80 },
    route: { type: String, required: true, trim: true, maxlength: 80 }
  },
  { _id: false }
);

const medicineSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    activeIngredient: { type: String, trim: true, maxlength: 120, default: '' },
    strengths: { type: [medicineStrengthSchema], default: [] },
    safetyInformation: { type: String, trim: true, maxlength: 2000, default: '' },
    safetyInformationSource: { type: String, trim: true, maxlength: 300, default: '' },
    isActive: { type: Boolean, default: true, index: true }
  },
  { timestamps: true }
);

medicineSchema.index({ name: 1, activeIngredient: 1 }, { unique: true });

export const Medicine = mongoose.model('Medicine', medicineSchema);
