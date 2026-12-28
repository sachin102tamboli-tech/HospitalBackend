import mongoose from 'mongoose';

const invoiceItemSchema = new mongoose.Schema(
  {
    chargeMasterId: { type: mongoose.Schema.Types.ObjectId, ref: 'ChargeMaster', default: null },
    description: { type: String, required: true, trim: true, maxlength: 200 },
    quantity: { type: Number, min: 1, max: 100000, required: true },
    unitPrice: { type: Number, min: 0, required: true },
    lineTotal: { type: Number, min: 0, required: true }
  },
  { _id: false }
);

const invoiceSchema = new mongoose.Schema(
  {
    invoiceNumber: { type: String, required: true, unique: true, index: true },
    patientId: { type: mongoose.Schema.Types.ObjectId, ref: 'Patient', required: true, index: true },
    items: { type: [invoiceItemSchema], required: true, validate: (items) => items.length > 0 },
    subtotal: { type: Number, min: 0, required: true },
    tax: { type: Number, min: 0, required: true, default: 0 },
    total: { type: Number, min: 0, required: true },
    amountPaid: { type: Number, min: 0, required: true, default: 0 },
    balance: { type: Number, min: 0, required: true },
    dueDate: { type: Date, default: null },
    status: { type: String, enum: ['pending', 'partially_paid', 'paid', 'void'], default: 'pending', index: true },
    notes: { type: String, trim: true, maxlength: 1000, default: '' },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }
  },
  { timestamps: true }
);

export const Invoice = mongoose.model('Invoice', invoiceSchema);
