import mongoose from 'mongoose';

const paymentSchema = new mongoose.Schema(
  {
    invoiceId: { type: mongoose.Schema.Types.ObjectId, ref: 'Invoice', required: true, index: true },
    receiptNumber: { type: String, required: true, unique: true, index: true },
    amount: { type: Number, min: 0.01, required: true },
    refundedAmount: { type: Number, min: 0, default: 0 },
    method: { type: String, enum: ['cash', 'card', 'bank_transfer', 'insurance', 'other'], required: true },
    transactionReference: { type: String, trim: true, maxlength: 120, default: '' },
    status: { type: String, enum: ['completed', 'partially_refunded', 'refunded'], default: 'completed', index: true },
    recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    refundReason: { type: String, trim: true, maxlength: 1000, default: '' },
    refundedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    refundedAt: { type: Date, default: null }
  },
  { timestamps: true }
);

export const Payment = mongoose.model('Payment', paymentSchema);
