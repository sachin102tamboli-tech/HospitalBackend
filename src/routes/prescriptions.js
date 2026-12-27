import { Router } from 'express';
import { z } from 'zod';
import { Doctor } from '../models/doctor.js';
import { Medicine } from '../models/medicine.js';
import { Patient } from '../models/patient.js';
import { Prescription } from '../models/prescription.js';
import { StockMovement } from '../models/stock-movement.js';
import { Visit } from '../models/visit.js';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { validate } from '../middleware/validate.js';
import { prescriptionSchema } from '../validation/schemas.js';
import { asyncHandler } from '../utils/async-handler.js';
import { assertObjectId } from '../utils/domain.js';
import { HttpError } from '../utils/http-error.js';
import { recordAudit } from '../services/audit.js';

const router = Router();
router.use(authenticate);

async function formatPrescription(prescription) {
  await prescription.populate([
    { path: 'patientId', select: 'patientNumber name allergies' },
    { path: 'visitId', select: 'visitDate diagnosis' },
    { path: 'doctorId', populate: { path: 'userId', select: 'name' } }
  ]);
  const [firstName = '', ...lastName] = prescription.patientId.name.split(/\s+/);
  return {
    ...prescription.toObject(),
    patient: {
      _id: prescription.patientId.id,
      patientId: prescription.patientId.patientNumber,
      firstName,
      lastName: lastName.join(' '),
      allergies: prescription.patientId.allergies
    },
    visitDate: prescription.visitId.visitDate,
    diagnosis: prescription.visitId.diagnosis,
    doctor: { name: prescription.doctorId.userId?.name ?? '' }
  };
}

async function requireOwnedVisit(req, visitId) {
  assertObjectId(visitId, 'Visit ID');
  const visit = await Visit.findById(visitId);
  if (!visit) throw new HttpError(404, 'Visit not found');
  if (req.user.roles.includes('doctor') && !req.user.roles.includes('admin')) {
    const doctor = await Doctor.findOne({ userId: req.user.id });
    if (!doctor || visit.doctorId.toString() !== doctor.id) {
      throw new HttpError(403, 'Doctors can only prescribe for their own visits');
    }
    return { visit, doctor };
  }
  const doctor = await Doctor.findById(visit.doctorId);
  if (!doctor) throw new HttpError(409, 'Visit has no active doctor profile');
  return { visit, doctor };
}

router.get(
  '/',
  authorize('admin', 'doctor', 'pharmacist'),
  asyncHandler(async (req, res) => {
    const filter = {};
    if (req.user.roles.includes('pharmacist') && !req.user.roles.includes('admin')) {
      filter.status = { $in: ['finalized', 'partially_dispensed'] };
    } else if (req.query.status) {
      filter.status = req.query.status;
    }
    if (req.user.roles.includes('doctor') && !req.user.roles.includes('admin')) {
      const doctor = await Doctor.findOne({ userId: req.user.id });
      if (!doctor) throw new HttpError(403, 'No doctor profile is linked to this account');
      filter.doctorId = doctor.id;
    }
    if (req.query.visitId) {
      assertObjectId(req.query.visitId, 'Visit ID');
      filter.visitId = req.query.visitId;
    }
    const prescriptions = await Prescription.find(filter)
      .sort({ createdAt: -1 })
      .limit(200);
    const items = await Promise.all(prescriptions.map(formatPrescription));
    res.json({ items });
  })
);

router.post(
  '/visits/:visitId/prescriptions',
  authorize('admin', 'doctor'),
  validate(prescriptionSchema),
  asyncHandler(async (req, res) => {
    const { visit, doctor } = await requireOwnedVisit(req, req.params.visitId);
    if (visit.status !== 'open') throw new HttpError(409, 'A prescription can only be drafted during an open visit');
    const medicineIds = [...new Set(req.body.items.map((item) => item.medicineId))];
    const medicines = await Medicine.find({ _id: { $in: medicineIds }, isActive: true });
    if (medicines.length !== medicineIds.length) {
      throw new HttpError(400, 'Every prescribed medicine must be active in the approved catalogue');
    }
    const medicineById = new Map(medicines.map((medicine) => [medicine.id, medicine]));
    const items = req.body.items.map((item) => {
      const medicine = medicineById.get(item.medicineId);
      const approvedStrength = medicine.strengths.some((entry) =>
        entry.strength === item.strength &&
        entry.formulation === item.formulation &&
        entry.route === item.route
      );
      if (!approvedStrength) {
        throw new HttpError(400, `${medicine.name} does not have that strength, formulation, and route in the catalogue`);
      }
      return { ...item, medicineName: medicine.name };
    });
    const previous = await Prescription.findOne({ visitId: visit.id }).sort({ version: -1 });
    if (previous && previous.status !== 'superseded') {
      throw new HttpError(409, 'A prescription version already exists; use the amendment workflow');
    }
    const prescription = await Prescription.create({
      patientId: visit.patientId,
      visitId: visit.id,
      doctorId: doctor.id,
      version: (previous?.version ?? 0) + 1,
      items,
      clinicalNotes: req.body.clinicalNotes,
      createdBy: req.user.id
    });
    const patient = await Patient.findById(visit.patientId).select('allergies');
    await recordAudit(req, {
      action: 'prescription.drafted',
      resourceType: 'prescription',
      resourceId: prescription.id
    });
    res.status(201).json({
      prescription: await formatPrescription(prescription),
      allergyReview: patient?.allergies ?? []
    });
  })
);

router.get(
  '/:id',
  authorize('admin', 'doctor', 'pharmacist'),
  asyncHandler(async (req, res) => {
    assertObjectId(req.params.id, 'Prescription ID');
    const prescription = await Prescription.findById(req.params.id);
    if (!prescription) throw new HttpError(404, 'Prescription not found');
    if (req.user.roles.includes('doctor') && !req.user.roles.includes('admin')) {
      const doctor = await Doctor.findOne({ userId: req.user.id });
      if (!doctor || prescription.doctorId.toString() !== doctor.id) {
        throw new HttpError(403, 'Doctors can only view their own prescriptions');
      }
    }
    res.json({ prescription: await formatPrescription(prescription) });
  })
);

router.post(
  '/:id/finalize',
  authorize('admin', 'doctor'),
  asyncHandler(async (req, res) => {
    assertObjectId(req.params.id, 'Prescription ID');
    const prescription = await Prescription.findById(req.params.id);
    if (!prescription) throw new HttpError(404, 'Prescription not found');
    if (req.user.roles.includes('doctor') && !req.user.roles.includes('admin')) {
      const doctor = await Doctor.findOne({ userId: req.user.id });
      if (!doctor || prescription.doctorId.toString() !== doctor.id) {
        throw new HttpError(403, 'Doctors can only finalize their own prescriptions');
      }
    }
    if (prescription.status !== 'draft') throw new HttpError(409, 'Only a draft prescription can be finalized');
    prescription.status = 'finalized';
    prescription.finalizedAt = new Date();
    prescription.finalizedBy = req.user.id;
    await prescription.save();
    await recordAudit(req, {
      action: 'prescription.finalized',
      resourceType: 'prescription',
      resourceId: prescription.id
    });
    res.json({ prescription: await formatPrescription(prescription) });
  })
);

router.post(
  '/:id/cancel',
  authorize('admin', 'doctor'),
  validate(z.object({ reason: z.string().trim().min(1).max(1000) })),
  asyncHandler(async (req, res) => {
    assertObjectId(req.params.id, 'Prescription ID');
    const prescription = await Prescription.findById(req.params.id);
    if (!prescription) throw new HttpError(404, 'Prescription not found');
    if (req.user.roles.includes('doctor') && !req.user.roles.includes('admin')) {
      const doctor = await Doctor.findOne({ userId: req.user.id });
      if (!doctor || prescription.doctorId.toString() !== doctor.id) {
        throw new HttpError(403, 'Doctors can only cancel their own prescriptions');
      }
    }
    if (!['draft', 'finalized', 'partially_dispensed'].includes(prescription.status)) {
      throw new HttpError(409, 'Only an active prescription can be cancelled');
    }
    const dispensed = await StockMovement.exists({ prescriptionId: prescription.id, movementType: 'dispense' });
    if (dispensed) throw new HttpError(409, 'A prescription with dispensed items cannot be cancelled');
    prescription.status = 'cancelled';
    prescription.amendmentReason = req.body.reason;
    await prescription.save();
    await recordAudit(req, {
      action: 'prescription.cancelled',
      resourceType: 'prescription',
      resourceId: prescription.id,
      metadata: { reason: req.body.reason, version: prescription.version }
    });
    res.json({ prescription: await formatPrescription(prescription) });
  })
);

router.post(
  '/:id/amend',
  authorize('admin', 'doctor'),
  validate(prescriptionSchema.extend({
    reason: z.string().trim().min(1).max(1000)
  })),
  asyncHandler(async (req, res) => {
    assertObjectId(req.params.id, 'Prescription ID');
    const original = await Prescription.findById(req.params.id);
    if (!original) throw new HttpError(404, 'Prescription not found');
    if (!['finalized', 'partially_dispensed'].includes(original.status)) {
      throw new HttpError(409, 'Only a finalized prescription can be amended');
    }
    if (req.user.roles.includes('doctor') && !req.user.roles.includes('admin')) {
      const doctor = await Doctor.findOne({ userId: req.user.id });
      if (!doctor || original.doctorId.toString() !== doctor.id) {
        throw new HttpError(403, 'Doctors can only amend their own prescriptions');
      }
    }
    const dispensed = await StockMovement.exists({ prescriptionId: original.id, movementType: 'dispense' });
    if (dispensed) throw new HttpError(409, 'A prescription with dispensed items cannot be amended');
    const visit = await Visit.findById(original.visitId);
    if (!visit || visit.status !== 'open') throw new HttpError(409, 'The linked visit must remain open to amend the prescription');

    const medicineIds = [...new Set(req.body.items.map((item) => item.medicineId))];
    const medicines = await Medicine.find({ _id: { $in: medicineIds }, isActive: true });
    if (medicines.length !== medicineIds.length) {
      throw new HttpError(400, 'Every prescribed medicine must be active in the approved catalogue');
    }
    const medicineById = new Map(medicines.map((medicine) => [medicine.id, medicine]));
    const items = req.body.items.map((item) => {
      const medicine = medicineById.get(item.medicineId);
      if (!medicine.strengths.some((entry) =>
        entry.strength === item.strength &&
        entry.formulation === item.formulation &&
        entry.route === item.route
      )) {
        throw new HttpError(400, `${medicine.name} does not have that strength, formulation, and route in the catalogue`);
      }
      return { ...item, medicineName: medicine.name };
    });

    original.status = 'superseded';
    await original.save();
    const amendment = await Prescription.create({
      patientId: original.patientId,
      visitId: original.visitId,
      doctorId: original.doctorId,
      version: original.version + 1,
      status: 'draft',
      items,
      clinicalNotes: req.body.clinicalNotes,
      amendmentReason: req.body.reason,
      amendedFromId: original.id,
      createdBy: req.user.id
    });
    await recordAudit(req, {
      action: 'prescription.amended',
      resourceType: 'prescription',
      resourceId: amendment.id,
      metadata: { previousPrescriptionId: original.id, version: amendment.version, reason: req.body.reason }
    });
    res.status(201).json({ prescription: await formatPrescription(amendment) });
  })
);

export default router;
