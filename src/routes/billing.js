import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { Invoice } from '../models/invoice.js';
import { Patient } from '../models/patient.js';
import { Payment } from '../models/payment.js';
import { ChargeMaster } from '../models/charge-master.js';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { validate } from '../middleware/validate.js';
import { invoiceSchema, paymentSchema } from '../validation/schemas.js';
import { asyncHandler } from '../utils/async-handler.js';
import { assertObjectId, formatPatient, money } from '../utils/domain.js';
import { runTransaction } from '../utils/transactions.js';
import { HttpError } from '../utils/http-error.js';
import { recordAudit } from '../services/audit.js';

const router = Router();
router.use(authenticate);

function invoiceNumber() {
  return `INV-${randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase()}`;
}

function receiptNumber() {
  return `RCT-${randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase()}`;
}

function formatInvoice(invoice) {
  return {
    ...invoice.toObject(),
    patient: formatPatient(invoice.patientId)
  };
}

function populateInvoice(query) {
  return query.populate('patientId', 'patientNumber name mobile');
}

router.get(
  '/',
  authorize('admin', 'receptionist', 'billing_staff'),
  asyncHandler(async (req, res) => {
    const filter = {};
    if (req.query.status) filter.status = req.query.status;
    const invoices = await populateInvoice(Invoice.find(filter).sort({ createdAt: -1 }).limit(500));
    res.json({ items: invoices.map(formatInvoice) });
  })
);

router.post(
  '/',
  authorize('admin', 'receptionist', 'billing_staff'),
  validate(invoiceSchema),
  asyncHandler(async (req, res) => {
    const patient = await Patient.findOne({ _id: req.body.patientId, isActive: true });
    if (!patient) throw new HttpError(400, 'An active patient is required');
    const chargeIds = [...new Set(req.body.items.map((item) => item.chargeMasterId).filter(Boolean))];
    const charges = chargeIds.length
      ? await ChargeMaster.find({ _id: { $in: chargeIds }, isActive: true })
      : [];
    if (charges.length !== chargeIds.length) {
      throw new HttpError(400, 'One or more selected charge master items are unavailable');
    }
    const chargeById = new Map(charges.map((charge) => [charge.id, charge]));
    const items = req.body.items.map((item) => {
      const charge = item.chargeMasterId ? chargeById.get(item.chargeMasterId) : null;
      const unitPrice = money(charge ? charge.unitPrice : item.unitPrice);
      return {
        ...(charge ? { chargeMasterId: charge.id } : {}),
        description: charge ? `${charge.name} (${charge.unit})` : item.description,
        quantity: item.quantity,
        unitPrice,
        lineTotal: money(item.quantity * unitPrice)
      };
    });
    const subtotal = money(items.reduce((sum, item) => sum + item.lineTotal, 0));
    const tax = money(req.body.tax);
    const total = money(subtotal + tax);
    const invoice = await Invoice.create({
      invoiceNumber: invoiceNumber(),
      patientId: patient.id,
      items,
      subtotal,
      tax,
      total,
      balance: total,
      dueDate: req.body.dueDate ?? null,
      notes: req.body.notes,
      createdBy: req.user.id
    });
    await recordAudit(req, {
      action: 'invoice.created',
      resourceType: 'invoice',
      resourceId: invoice.id,
      metadata: { total }
    });
    res.status(201).json({ invoice: formatInvoice(await populateInvoice(Invoice.findById(invoice.id))) });
  })
);

router.get(
  '/:id',
  authorize('admin', 'receptionist', 'billing_staff'),
  asyncHandler(async (req, res) => {
    assertObjectId(req.params.id, 'Invoice ID');
    const invoice = await populateInvoice(Invoice.findById(req.params.id));
    if (!invoice) throw new HttpError(404, 'Invoice not found');
    res.json({ invoice: formatInvoice(invoice) });
  })
);

router.post(
  '/:id/payments',
  authorize('admin', 'billing_staff'),
  validate(paymentSchema),
  asyncHandler(async (req, res) => {
    assertObjectId(req.params.id, 'Invoice ID');
    const { invoice, payment } = await runTransaction(async (session) => {
      const invoice = await Invoice.findById(req.params.id).session(session);
      if (!invoice) throw new HttpError(404, 'Invoice not found');
      if (invoice.status === 'void') throw new HttpError(409, 'A void invoice cannot receive payments');
      const amount = money(req.body.amount);
      if (amount > invoice.balance) throw new HttpError(409, 'Payment exceeds the outstanding balance');
      invoice.amountPaid = money(invoice.amountPaid + amount);
      invoice.balance = money(invoice.balance - amount);
      invoice.status = invoice.balance === 0 ? 'paid' : 'partially_paid';
      await invoice.save({ session });
      const [payment] = await Payment.create([{
        invoiceId: invoice.id,
        receiptNumber: receiptNumber(),
        amount,
        method: req.body.method,
        transactionReference: req.body.transactionReference,
        recordedBy: req.user.id
      }], { session });
      return { invoice, payment };
    });
    await recordAudit(req, {
      action: 'payment.recorded',
      resourceType: 'payment',
      resourceId: payment.id,
      metadata: { invoiceId: invoice.id, amount: payment.amount, method: payment.method }
    });
    res.status(201).json({
      payment: payment.toObject(),
      invoice: formatInvoice(await populateInvoice(Invoice.findById(invoice.id)))
    });
  })
);

router.get(
  '/:id/receipts',
  authorize('admin', 'billing_staff', 'receptionist'),
  asyncHandler(async (req, res) => {
    assertObjectId(req.params.id, 'Invoice ID');
    if (!await Invoice.exists({ _id: req.params.id })) throw new HttpError(404, 'Invoice not found');
    const items = await Payment.find({ invoiceId: req.params.id }).sort({ createdAt: -1 });
    res.json({ items });
  })
);

router.post(
  '/:id/void',
  authorize('admin', 'billing_staff'),
  asyncHandler(async (req, res) => {
    assertObjectId(req.params.id, 'Invoice ID');
    const invoice = await Invoice.findById(req.params.id);
    if (!invoice) throw new HttpError(404, 'Invoice not found');
    if (invoice.amountPaid > 0) throw new HttpError(409, 'Refund recorded payments before voiding this invoice');
    if (invoice.status === 'void') throw new HttpError(409, 'Invoice is already void');
    invoice.status = 'void';
    await invoice.save();
    await recordAudit(req, {
      action: 'invoice.voided',
      resourceType: 'invoice',
      resourceId: invoice.id
    });
    res.json({ invoice: formatInvoice(await populateInvoice(Invoice.findById(invoice.id))) });
  })
);

export default router;
