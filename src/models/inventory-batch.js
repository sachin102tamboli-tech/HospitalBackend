import mongoose from 'mongoose';

const inventoryBatchSchema = new mongoose.Schema(
  {
    medicineId: { type: mongoose.Schema.Types.ObjectId, ref: 'Medicine', required: true, index: true },
    batchNumber: { type: String, required: true, trim: true, maxlength: 80 },
    expiryDate: { type: Date, required: true },
    quantity: { type: Number, min: 0, required: true, default: 0 },
    reorderLevel: { type: Number, min: 0, required: true, default: 0 },
    unitPrice: { type: Number, min: 0, required: true, default: 0 },
    isActive: { type: Boolean, default: true }
  },
  { timestamps: true }
);

inventoryBatchSchema.index({ medicineId: 1, batchNumber: 1 }, { unique: true });

export const InventoryBatch = mongoose.model('InventoryBatch', inventoryBatchSchema);
