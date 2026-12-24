import { Router } from 'express';
import { Invoice } from '../models/invoice.js';
import { Payment } from '../models/payment.js';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { refundSchema } from '../validation/schemas.js';
import { asyncHandler } from '../utils/async-handler.js';
import { assertObjectId, formatPatient, money } from '../utils/domain.js';
import { runTransaction } from '../utils/transactions.js';
import { HttpError } from '../utils/http-error.js';
import { recordAudit } from '../services/audit.js';

const router = Router();
router.use(authenticate, authorize('admin', 'billing_staff'));

async function formatInvoice(invoice) {
  await invoice.populate('patientId', 'patientNumber name mobile');
  return { ...invoice.toObject(), patient: formatPatient(invoice.patientId) };
}

router.post(
  '/:id/refund',
  asyncHandler(async (req, res) => {
    assertObjectId(req.params.id, 'Payment ID');
    const payment = await Payment.findById(req.params.id);
    if (!payment) throw new HttpError(404, 'Payment not found');
    const remaining = money(payment.amount - payment.refundedAmount);
    const parsed = refundSchema.safeParse({
      amount: req.body?.amount ?? remaining,
      reason: req.body?.reason
    });
    if (!parsed.success) {
      throw new HttpError(400, parsed.error.issues.map((issue) => issue.message).join('; '));
    }

    const result = await runTransaction(async (session) => {
      const currentPayment = await Payment.findById(payment.id).session(session);
      if (!currentPayment) throw new HttpError(404, 'Payment not found');
      const refundable = money(currentPayment.amount - currentPayment.refundedAmount);
      if (parsed.data.amount > refundable) {
        throw new HttpError(409, 'Refund exceeds the unrefunded payment amount');
      }
      currentPayment.refundedAmount = money(currentPayment.refundedAmount + parsed.data.amount);
      currentPayment.status = currentPayment.refundedAmount === currentPayment.amount
        ? 'refunded'
        : 'partially_refunded';
      currentPayment.refundReason = parsed.data.reason;
      currentPayment.refundedBy = req.user.id;
      currentPayment.refundedAt = new Date();
      await currentPayment.save({ session });

      const invoice = await Invoice.findById(currentPayment.invoiceId).session(session);
      if (!invoice) throw new HttpError(409, 'The payment invoice no longer exists');
      invoice.amountPaid = money(Math.max(0, invoice.amountPaid - parsed.data.amount));
      invoice.balance = money(Math.min(invoice.total, invoice.balance + parsed.data.amount));
      invoice.status = invoice.balance === 0 ? 'paid' : invoice.amountPaid > 0 ? 'partially_paid' : 'pending';
      await invoice.save({ session });
      return { payment: currentPayment, invoice };
    });

    await recordAudit(req, {
      action: 'payment.refunded',
      resourceType: 'payment',
      resourceId: result.payment.id,
      metadata: { invoiceId: result.invoice.id, amount: parsed.data.amount, reason: parsed.data.reason }
    });
    const invoice = await Invoice.findById(result.invoice.id);
    res.json({ payment: result.payment, invoice: await formatInvoice(invoice) });
  })
);

export default router;
