import mongoose from 'mongoose';

const stockMovementSchema = new mongoose.Schema(
  {
    batchId: { type: mongoose.Schema.Types.ObjectId, ref: 'InventoryBatch', required: true, index: true },
    medicineId: { type: mongoose.Schema.Types.ObjectId, ref: 'Medicine', required: true },
    movementType: { type: String, enum: ['receipt', 'adjustment', 'dispense', 'return'], required: true },
    quantityDelta: { type: Number, required: true },
    prescriptionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Prescription', default: null },
    prescriptionItemId: { type: mongoose.Schema.Types.ObjectId, default: null },
    patientId: { type: mongoose.Schema.Types.ObjectId, ref: 'Patient', default: null },
    note: { type: String, trim: true, maxlength: 500, default: '' },
    actorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }
  },
  { timestamps: true }
);

export const StockMovement = mongoose.model('StockMovement', stockMovementSchema);
