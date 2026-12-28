import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { Admission } from '../models/admission.js';
import { Bed } from '../models/bed.js';
import { Doctor } from '../models/doctor.js';
import { NursingObservation } from '../models/nursing-observation.js';
import { Patient } from '../models/patient.js';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { validate } from '../middleware/validate.js';
import { admissionSchema, bedTransferSchema, dischargeSchema, nursingObservationSchema } from '../validation/schemas.js';
import { asyncHandler } from '../utils/async-handler.js';
import { assertObjectId, formatDoctor, formatPatient } from '../utils/domain.js';
import { runTransaction } from '../utils/transactions.js';
import { HttpError } from '../utils/http-error.js';
import { recordAudit } from '../services/audit.js';

const router = Router();
router.use(authenticate);

function admissionNumber() {
  return `ADM-${randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase()}`;
}

function formatAdmission(admission) {
  const bed = admission.bedId;
  return {
    _id: admission.id,
    admissionNumber: admission.admissionNumber,
    patient: formatPatient(admission.patientId),
    attendingDoctor: formatDoctor(admission.attendingDoctorId),
    bedId: bed?.id,
    ward: bed?.ward ?? '',
    room: bed?.room ?? '',
    bed: bed?.bedNumber ?? '',
    unitType: bed?.unitType ?? 'general',
    roomType: bed?.roomType ?? 'shared',
    dailyRate: bed?.dailyRate ?? 0,
    transferCount: admission.transferHistory?.length ?? 0,
    reason: admission.reason,
    status: admission.status,
    admittedAt: admission.admittedAt,
    dischargedAt: admission.dischargedAt,
    dischargeSummary: admission.dischargeSummary
  };
}

const populateAdmission = (query) => query
  .populate('patientId', 'patientNumber name mobile')
  .populate({ path: 'attendingDoctorId', populate: { path: 'userId', select: 'name' } })
  .populate('bedId');

router.get(
  '/',
  authorize('admin', 'doctor', 'nurse', 'receptionist'),
  asyncHandler(async (req, res) => {
    const filter = {};
    if (req.query.status) filter.status = req.query.status;
    if (req.query.patientId) {
      assertObjectId(req.query.patientId, 'Patient ID');
      filter.patientId = req.query.patientId;
    }
    const items = await populateAdmission(Admission.find(filter).sort({ admittedAt: -1 }).limit(500));
    res.json({ items: items.map(formatAdmission) });
  })
);

router.post(
  '/',
  authorize('admin', 'doctor', 'nurse'),
  validate(admissionSchema),
  asyncHandler(async (req, res) => {
    const patient = await Patient.findOne({ _id: req.body.patientId, isActive: true });
    const doctor = await Doctor.findOne({ _id: req.body.attendingDoctorId, isActive: true });
    if (!patient || !doctor) throw new HttpError(400, 'An active patient and attending doctor are required');
    let bed;
    if (req.body.bedId) {
      assertObjectId(req.body.bedId, 'Bed ID');
      bed = await Bed.findById(req.body.bedId);
    } else {
      bed = await Bed.findOne({
        ward: req.body.ward,
        room: req.body.room ?? '',
        bedNumber: req.body.bedNumber,
        isActive: true
      });
    }
    if (!bed || !bed.isActive) throw new HttpError(400, 'Select an active bed from the bed register');

    const admission = await runTransaction(async (session) => {
      const reservedBed = await Bed.findOneAndUpdate(
        { _id: bed.id, isActive: true, isOccupied: false },
        { $set: { isOccupied: true } },
        { new: true, session }
      );
      if (!reservedBed) throw new HttpError(409, 'This bed is already occupied');
      const [created] = await Admission.create([{
        admissionNumber: admissionNumber(),
        patientId: patient.id,
        attendingDoctorId: doctor.id,
        bedId: reservedBed.id,
        reason: req.body.reason,
        admittedAt: req.body.admittedAt ?? new Date(),
        admittedBy: req.user.id
      }], { session });
      reservedBed.currentAdmissionId = created.id;
      await reservedBed.save({ session });
      return created;
    });
    await recordAudit(req, {
      action: 'admission.created',
      resourceType: 'admission',
      resourceId: admission.id,
      metadata: { bedId: bed.id }
    });
    res.status(201).json({ admission: formatAdmission(await populateAdmission(Admission.findById(admission.id))) });
  })
);

router.patch(
  '/:id/discharge',
  authorize('admin', 'doctor', 'nurse'),
  validate(dischargeSchema),
  asyncHandler(async (req, res) => {
    assertObjectId(req.params.id, 'Admission ID');
    const admission = await runTransaction(async (session) => {
      const current = await Admission.findById(req.params.id).session(session);
      if (!current) throw new HttpError(404, 'Admission not found');
      if (current.status !== 'admitted') throw new HttpError(409, 'Admission is already discharged');
      current.status = 'discharged';
      current.dischargeSummary = req.body.dischargeSummary;
      current.dischargedAt = new Date();
      current.dischargedBy = req.user.id;
      await current.save({ session });
      const bed = await Bed.findOneAndUpdate(
        { _id: current.bedId, currentAdmissionId: current.id },
        { $set: { isOccupied: false, currentAdmissionId: null } },
        { new: true, session }
      );
      if (!bed) throw new HttpError(409, 'The assigned bed is inconsistent; discharge was not completed');
      return current;
    });
    await recordAudit(req, {
      action: 'admission.discharged',
      resourceType: 'admission',
      resourceId: admission.id
    });
    res.json({ admission: formatAdmission(await populateAdmission(Admission.findById(admission.id))) });
  })
);

router.post(
  '/:id/transfer',
  authorize('admin', 'doctor', 'nurse'),
  validate(bedTransferSchema),
  asyncHandler(async (req, res) => {
    assertObjectId(req.params.id, 'Admission ID');
    const { admission, fromBedId } = await runTransaction(async (session) => {
      const current = await Admission.findById(req.params.id).session(session);
      if (!current) throw new HttpError(404, 'Admission not found');
      if (current.status !== 'admitted') throw new HttpError(409, 'Only an active inpatient can be transferred');
      if (current.bedId.toString() === req.body.bedId) {
        throw new HttpError(400, 'Select a different bed for transfer');
      }

      const destination = await Bed.findOneAndUpdate(
        { _id: req.body.bedId, isActive: true, isOccupied: false },
        { $set: { isOccupied: true, currentAdmissionId: current.id } },
        { new: true, session }
      );
      if (!destination) throw new HttpError(409, 'The destination bed is unavailable');

      const previousBedId = current.bedId;
      const released = await Bed.findOneAndUpdate(
        { _id: previousBedId, isOccupied: true, currentAdmissionId: current.id },
        { $set: { isOccupied: false, currentAdmissionId: null } },
        { new: true, session }
      );
      if (!released) {
        throw new HttpError(409, 'The current bed assignment is inconsistent; transfer was not completed');
      }

      current.transferHistory.push({
        fromBedId: previousBedId,
        toBedId: destination.id,
        reason: req.body.reason,
        transferredAt: new Date(),
        transferredBy: req.user.id
      });
      current.bedId = destination.id;
      await current.save({ session });
      return { admission: current, fromBedId: previousBedId.toString() };
    });
    await recordAudit(req, {
      action: 'admission.transferred',
      resourceType: 'admission',
      resourceId: admission.id,
      metadata: { fromBedId, toBedId: req.body.bedId }
    });
    res.json({ admission: formatAdmission(await populateAdmission(Admission.findById(admission.id))) });
  })
);

router.get(
  '/:id/observations',
  authorize('admin', 'doctor', 'nurse'),
  asyncHandler(async (req, res) => {
    assertObjectId(req.params.id, 'Admission ID');
    if (!await Admission.exists({ _id: req.params.id })) throw new HttpError(404, 'Admission not found');
    const items = await NursingObservation.find({ admissionId: req.params.id })
      .populate('recordedBy', 'name')
      .sort({ observedAt: -1 })
      .limit(200);
    res.json({ items });
  })
);

router.post(
  '/:id/observations',
  authorize('admin', 'doctor', 'nurse'),
  validate(nursingObservationSchema),
  asyncHandler(async (req, res) => {
    assertObjectId(req.params.id, 'Admission ID');
    const admission = await Admission.findOne({ _id: req.params.id, status: 'admitted' });
    if (!admission) throw new HttpError(404, 'Active admission not found');
    const observation = await NursingObservation.create({
      admissionId: admission.id,
      patientId: admission.patientId,
      observedAt: req.body.observedAt ?? new Date(),
      vitals: req.body.vitals,
      note: req.body.note,
      recordedBy: req.user.id
    });
    await observation.populate('recordedBy', 'name');
    await recordAudit(req, {
      action: 'nursing_observation.created',
      resourceType: 'nursing_observation',
      resourceId: observation.id
    });
    res.status(201).json({ observation });
  })
);

export default router;
