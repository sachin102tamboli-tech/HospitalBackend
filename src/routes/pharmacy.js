import { Router } from 'express';
import { InventoryBatch } from '../models/inventory-batch.js';
import { Medicine } from '../models/medicine.js';
import { Patient } from '../models/patient.js';
import { Prescription } from '../models/prescription.js';
import { StockMovement } from '../models/stock-movement.js';
import { Visit } from '../models/visit.js';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { validate } from '../middleware/validate.js';
import { inventoryBatchSchema, pharmacyBatchSchema } from '../validation/schemas.js';
import { asyncHandler } from '../utils/async-handler.js';
import { assertObjectId, formatPatient } from '../utils/domain.js';
import { HttpError } from '../utils/http-error.js';
import { recordAudit } from '../services/audit.js';
import { runTransaction } from '../utils/transactions.js';

const router = Router();
router.use(authenticate);

function formatBatch(batch) {
  return {
    _id: batch.id,
    medicineId: batch.medicineId?.id ?? batch.medicineId,
    name: batch.medicineId?.name ?? '',
    batchNumber: batch.batchNumber,
    expiryDate: batch.expiryDate,
    quantity: batch.quantity,
    reorderLevel: batch.reorderLevel,
    unitPrice: batch.unitPrice,
    active: batch.isActive
  };
}

const populatedBatch = (query) => query.populate('medicineId', 'name');

router.get(
  '/',
  authorize('admin', 'pharmacist'),
  asyncHandler(async (req, res) => {
    const batches = await populatedBatch(InventoryBatch.find({ isActive: true }).sort({ expiryDate: 1 }).limit(500));
    const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    res.json({
      items: batches
        .map(formatBatch)
        .filter((batch) => !query || new RegExp(escaped, 'i').test(`${batch.name} ${batch.batchNumber}`))
    });
  })
);

router.post(
  '/',
  authorize('admin', 'pharmacist'),
  validate(pharmacyBatchSchema),
  asyncHandler(async (req, res) => {
    const medicine = await Medicine.findOne({ _id: req.body.medicineId, isActive: true });
    if (!medicine) throw new HttpError(400, 'Select an active medicine from the approved catalogue');
    const batch = await InventoryBatch.create({
      medicineId: medicine.id,
      batchNumber: req.body.batchNumber,
      expiryDate: req.body.expiryDate,
      quantity: req.body.quantity,
      reorderLevel: req.body.reorderLevel,
      unitPrice: req.body.unitPrice
    });
    if (batch.quantity > 0) {
      await StockMovement.create({
        batchId: batch.id,
        medicineId: medicine.id,
        movementType: 'receipt',
        quantityDelta: batch.quantity,
        note: 'Opening stock',
        actorId: req.user.id
      });
    }
    await recordAudit(req, {
      action: 'inventory_batch.created',
      resourceType: 'inventory_batch',
      resourceId: batch.id
    });
    res.status(201).json({ medicine: formatBatch(await populatedBatch(InventoryBatch.findById(batch.id))) });
  })
);

router.patch(
  '/:id',
  authorize('admin', 'pharmacist'),
  validate(inventoryBatchSchema.omit({ medicineId: true }).partial()),
  asyncHandler(async (req, res) => {
    assertObjectId(req.params.id, 'Inventory batch ID');
    const batch = await InventoryBatch.findById(req.params.id);
    if (!batch) throw new HttpError(404, 'Inventory batch not found');
    if (req.body.quantity !== undefined && req.body.quantity !== batch.quantity) {
      await StockMovement.create({
        batchId: batch.id,
        medicineId: batch.medicineId,
        movementType: 'adjustment',
        quantityDelta: req.body.quantity - batch.quantity,
        note: 'Stock quantity adjustment',
        actorId: req.user.id
      });
    }
    Object.assign(batch, req.body);
    await batch.save();
    await recordAudit(req, {
      action: 'inventory_batch.updated',
      resourceType: 'inventory_batch',
      resourceId: batch.id
    });
    res.json({ medicine: formatBatch(await populatedBatch(InventoryBatch.findById(batch.id))) });
  })
);

router.get(
  '/prescriptions',
  authorize('admin', 'pharmacist'),
  asyncHandler(async (req, res) => {
    const prescriptions = await Prescription.find({ status: { $in: ['finalized', 'partially_dispensed'] } })
      .sort({ finalizedAt: -1 })
      .limit(200);
    const visits = await Visit.find({ _id: { $in: prescriptions.map((item) => item.visitId) } })
      .populate('patientId', 'patientNumber name mobile');
    const visitsById = new Map(visits.map((visit) => [visit.id, visit]));
    const items = prescriptions.map((prescription) => {
      const visit = visitsById.get(prescription.visitId.toString());
      return {
        _id: visit?.id ?? '',
        prescriptionId: prescription.id,
        visitDate: visit?.visitDate,
        diagnosis: visit?.diagnosis ?? '',
        patient: formatPatient(visit?.patientId),
        prescription: prescription.items.map((item) => ({
          medication: item.medicineName,
          dosage: item.dose,
          frequency: item.frequency,
          duration: item.duration,
          medicineId: item.medicineId,
          prescriptionItemId: item.id
        }))
      };
    }).filter((item) => item.patient);
    res.json({ items });
  })
);

router.post(
  '/:batchId/dispense',
  authorize('admin', 'pharmacist'),
  asyncHandler(async (req, res) => {
    assertObjectId(req.params.batchId, 'Inventory batch ID');
    assertObjectId(req.body?.patient, 'Patient ID');
    assertObjectId(req.body?.medicalRecord, 'Visit ID');
    const quantity = Number(req.body?.quantity);
    if (!Number.isInteger(quantity) || quantity < 1) {
      throw new HttpError(400, 'Dispense quantity must be a positive whole number');
    }
    const { patient, visit, batch, prescription, movement, updatedBatch } = await runTransaction(async (session) => {
      const patient = await Patient.findOne({ _id: req.body.patient, isActive: true }).session(session);
      const visit = await Visit.findOne({ _id: req.body.medicalRecord, patientId: req.body.patient }).session(session);
      const batch = await InventoryBatch.findById(req.params.batchId)
        .populate('medicineId', 'name')
        .session(session);
      if (!patient || !visit || !batch) throw new HttpError(404, 'Patient, visit, or inventory batch not found');
      if (batch.expiryDate <= new Date() || !batch.isActive) {
        throw new HttpError(409, 'Expired or inactive stock cannot be dispensed');
      }

      const prescription = await Prescription.findOne({
        visitId: visit.id,
        patientId: patient.id,
        status: { $in: ['finalized', 'partially_dispensed'] }
      }).sort({ version: -1 }).session(session);
      const item = prescription?.items.find((entry) => entry.medicineId.toString() === batch.medicineId.id);
      if (!prescription || !item) throw new HttpError(409, 'A finalized prescription for this medicine is required');
      const dispensed = await StockMovement.aggregate([
        { $match: { prescriptionId: prescription._id, prescriptionItemId: item._id, movementType: 'dispense' } },
        { $group: { _id: null, quantity: { $sum: { $abs: '$quantityDelta' } } } }
      ]).session(session);
      if ((dispensed[0]?.quantity ?? 0) + quantity > item.quantity) {
        throw new HttpError(409, 'Dispense quantity exceeds the remaining prescribed quantity');
      }
      const updatedBatch = await InventoryBatch.findOneAndUpdate(
        { _id: batch.id, isActive: true, expiryDate: { $gt: new Date() }, quantity: { $gte: quantity } },
        { $inc: { quantity: -quantity } },
        { new: true, session }
      ).populate('medicineId', 'name');
      if (!updatedBatch) throw new HttpError(409, 'Insufficient or expired stock');

      const [movement] = await StockMovement.create([{
        batchId: batch.id,
        medicineId: batch.medicineId.id,
        movementType: 'dispense',
        quantityDelta: -quantity,
        prescriptionId: prescription.id,
        prescriptionItemId: item.id,
        patientId: patient.id,
        note: String(req.body.notes ?? '').trim().slice(0, 500),
        actorId: req.user.id
      }], { session });
      const dispensedTotal = (dispensed[0]?.quantity ?? 0) + quantity;
      if (dispensedTotal === item.quantity) {
        const remainingItems = await Promise.all(prescription.items.map(async (prescriptionItem) => {
          const [total] = await StockMovement.aggregate([
            { $match: { prescriptionId: prescription._id, prescriptionItemId: prescriptionItem._id, movementType: 'dispense' } },
            { $group: { _id: null, quantity: { $sum: { $abs: '$quantityDelta' } } } }
          ]).session(session);
          return (total?.quantity ?? 0) >= prescriptionItem.quantity;
        }));
        prescription.status = remainingItems.every(Boolean) ? 'dispensed' : 'partially_dispensed';
      } else {
        prescription.status = 'partially_dispensed';
      }
      await prescription.save({ session });
      return { patient, visit, batch, prescription, movement, updatedBatch };
    });
    await recordAudit(req, {
      action: 'pharmacy.dispensed',
      resourceType: 'stock_movement',
      resourceId: movement.id,
      metadata: { batchId: batch.id, quantity, prescriptionId: prescription.id }
    });
    res.status(201).json({
      dispense: {
        _id: movement.id,
        medicine: { name: updatedBatch.medicineId.name, batchNumber: updatedBatch.batchNumber },
        patient: formatPatient(patient),
        medicalRecord: { diagnosis: visit.diagnosis },
        quantity,
        dispensedBy: { name: req.user.name ?? '' },
        createdAt: movement.createdAt
      },
      medicine: formatBatch(updatedBatch)
    });
  })
);

router.get(
  '/dispenses',
  authorize('admin', 'pharmacist'),
  asyncHandler(async (req, res) => {
    const movements = await StockMovement.find({ movementType: 'dispense' })
      .populate({ path: 'batchId', populate: { path: 'medicineId', select: 'name' } })
      .populate('patientId', 'patientNumber name mobile')
      .populate('actorId', 'name')
      .populate('prescriptionId', 'visitId');
    const visits = await Visit.find({
      _id: { $in: movements.map((movement) => movement.prescriptionId?.visitId).filter(Boolean) }
    }).select('diagnosis');
    const diagnosisByVisit = new Map(visits.map((visit) => [visit.id, visit.diagnosis]));
    res.json({
      items: movements.map((movement) => ({
        _id: movement.id,
        medicine: {
          name: movement.batchId?.medicineId?.name ?? '',
          batchNumber: movement.batchId?.batchNumber ?? ''
        },
        patient: formatPatient(movement.patientId),
        medicalRecord: {
          diagnosis: diagnosisByVisit.get(movement.prescriptionId?.visitId?.toString()) ?? ''
        },
        quantity: Math.abs(movement.quantityDelta),
        dispensedBy: { name: movement.actorId?.name ?? '' },
        createdAt: movement.createdAt
      }))
    });
  })
);

export default router;
