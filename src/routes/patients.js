import { Router } from 'express';
import { Patient } from '../models/patient.js';
import { Appointment } from '../models/appointment.js';
import { Admission } from '../models/admission.js';
import { LabOrder } from '../models/lab-order.js';
import { NursingObservation } from '../models/nursing-observation.js';
import { Prescription } from '../models/prescription.js';
import { Visit } from '../models/visit.js';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { validate } from '../middleware/validate.js';
import { createPatientSchema, patientSchema } from '../validation/schemas.js';
import { asyncHandler } from '../utils/async-handler.js';
import { getPagination } from '../utils/pagination.js';
import { HttpError } from '../utils/http-error.js';
import { recordAudit } from '../services/audit.js';

const router = Router();
router.use(authenticate);

router.get(
  '/',
  authorize('admin', 'doctor', 'receptionist', 'nurse'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = getPagination(req.query);
    const filter = { isActive: true };
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';

    if (search) {
      const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.$or = [
        { name: new RegExp(escaped, 'i') },
        { patientNumber: new RegExp(escaped, 'i') },
        { mobile: new RegExp(escaped, 'i') }
      ];
    }

    const [patients, total] = await Promise.all([
      Patient.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
      Patient.countDocuments(filter)
    ]);

    res.json({ data: patients, page, limit, total });
  })
);

router.post(
  '/',
  authorize('admin', 'receptionist'),
  validate(createPatientSchema),
  asyncHandler(async (req, res) => {
    const possibleDuplicates = req.body.mobile
      ? await Patient.find({ mobile: req.body.mobile, isActive: true }).select('patientNumber name mobile').limit(5)
      : [];

    if (possibleDuplicates.length && !req.body.confirmDuplicate) {
      await recordAudit(req, {
        action: 'patient.duplicate_warning',
        resourceType: 'patient',
        metadata: { matchCount: possibleDuplicates.length }
      });
      return res.status(409).json({
        error: 'Possible duplicate patients found; review them and confirm before creating another record',
        possibleDuplicates
      });
    }

    const { confirmDuplicate, ...patientData } = req.body;
    const patient = await Patient.create({
      ...patientData,
      createdBy: req.user.id,
      updatedBy: req.user.id
    });
    await recordAudit(req, {
      action: 'patient.created',
      resourceType: 'patient',
      resourceId: patient.id
    });

    res.status(201).json({ patient, possibleDuplicates });
  })
);

router.get(
  '/me',
  authorize('patient'),
  asyncHandler(async (req, res) => {
    const patient = await Patient.findOne({ userId: req.user.id, isActive: true })
      .select('patientNumber name dateOfBirth gender mobile email address allergies');
    if (!patient) throw new HttpError(404, 'Patient record not found');
    res.json({ patient });
  })
);

router.get(
  '/me/history',
  authorize('patient'),
  asyncHandler(async (req, res) => {
    const patient = await Patient.findOne({ userId: req.user.id, isActive: true });
    if (!patient) throw new HttpError(404, 'Patient record not found');
    const [appointments, visits, labOrders, prescriptions, admissions, observations] = await Promise.all([
      Appointment.find({ patientId: patient.id }).populate({ path: 'doctorId', populate: { path: 'userId', select: 'name' } }).sort({ startsAt: -1 }).limit(100),
      Visit.find({ patientId: patient.id }).populate({ path: 'doctorId', populate: { path: 'userId', select: 'name' } }).sort({ visitDate: -1 }).limit(100),
      LabOrder.find({ patientId: patient.id }).populate('verifiedBy', 'name').sort({ createdAt: -1 }).limit(100),
      Prescription.find({
        patientId: patient.id,
        status: { $in: ['finalized', 'partially_dispensed', 'dispensed', 'superseded'] }
      }).populate({ path: 'doctorId', populate: { path: 'userId', select: 'name' } }).sort({ createdAt: -1 }).limit(100),
      Admission.find({ patientId: patient.id }).populate({ path: 'attendingDoctorId', populate: { path: 'userId', select: 'name' } }).populate('bedId').sort({ admittedAt: -1 }).limit(100),
      NursingObservation.find({ patientId: patient.id }).populate('recordedBy', 'name').sort({ observedAt: -1 }).limit(100)
    ]);
    await recordAudit(req, {
      action: 'patient.portal_history_viewed',
      resourceType: 'patient',
      resourceId: patient.id
    });
    res.json({
      appointments: appointments.map((item) => ({
        _id: item.id,
        date: item.startsAt,
        status: item.status,
        reason: item.reason,
        doctor: item.doctorId?.userId?.name ?? ''
      })),
      visits: visits.map((item) => ({
        _id: item.id,
        visitDate: item.visitDate,
        diagnosis: item.diagnosis,
        diagnosisStatus: item.diagnosisStatus,
        symptoms: item.symptoms,
        findings: item.findings,
        treatmentPlan: item.treatmentPlan,
        followUpDate: item.followUpDate,
        status: item.status,
        doctor: item.doctorId?.userId?.name ?? ''
      })),
      labOrders: labOrders.map((item) => ({
        _id: item.id,
        createdAt: item.createdAt,
        testName: item.testName,
        specimen: item.specimen,
        status: item.status,
        result: item.status === 'verified' ? item.result : '',
        verifiedBy: item.status === 'verified' ? item.verifiedBy?.name ?? '' : ''
      })),
      prescriptions: prescriptions.map((item) => ({
        _id: item.id,
        version: item.version,
        status: item.status,
        createdAt: item.createdAt,
        finalizedAt: item.finalizedAt,
        clinicalNotes: item.clinicalNotes,
        items: item.items.map((line) => ({
          medicineName: line.medicineName,
          strength: line.strength,
          formulation: line.formulation,
          dose: line.dose,
          route: line.route,
          frequency: line.frequency,
          duration: line.duration,
          quantity: line.quantity,
          instructions: line.instructions
        }))
      })),
      admissions: admissions.map((item) => ({
        _id: item.id,
        admissionNumber: item.admissionNumber,
        admittedAt: item.admittedAt,
        dischargedAt: item.dischargedAt,
        status: item.status,
        reason: item.reason,
        dischargeSummary: item.dischargeSummary,
        ward: item.bedId?.ward ?? '',
        bed: item.bedId?.bedNumber ?? ''
      })),
      observations: observations.map((item) => ({
        _id: item.id,
        observedAt: item.observedAt,
        vitals: item.vitals,
        note: item.note,
        recordedBy: item.recordedBy?.name ?? ''
      }))
    });
  })
);

router.get(
  '/:id/history',
  authorize('admin', 'doctor', 'nurse'),
  asyncHandler(async (req, res) => {
    const patient = await Patient.findOne({ _id: req.params.id, isActive: true });
    if (!patient) throw new HttpError(404, 'Patient not found');
    const [appointments, visits, labOrders, prescriptions, admissions, observations] = await Promise.all([
      Appointment.find({ patientId: patient.id }).populate({ path: 'doctorId', populate: { path: 'userId', select: 'name' } }).sort({ startsAt: -1 }).limit(100),
      Visit.find({ patientId: patient.id }).populate({ path: 'doctorId', populate: { path: 'userId', select: 'name' } }).sort({ visitDate: -1 }).limit(100),
      LabOrder.find({ patientId: patient.id }).populate('verifiedBy', 'name').sort({ createdAt: -1 }).limit(100),
      Prescription.find({ patientId: patient.id }).populate({ path: 'doctorId', populate: { path: 'userId', select: 'name' } }).sort({ createdAt: -1 }).limit(100),
      Admission.find({ patientId: patient.id }).populate({ path: 'attendingDoctorId', populate: { path: 'userId', select: 'name' } }).populate('bedId').sort({ admittedAt: -1 }).limit(100),
      NursingObservation.find({ patientId: patient.id }).populate('recordedBy', 'name').sort({ observedAt: -1 }).limit(100)
    ]);
    await recordAudit(req, {
      action: 'patient.history_viewed',
      resourceType: 'patient',
      resourceId: patient.id
    });
    res.json({
      appointments: appointments.map((item) => ({
        _id: item.id,
        date: item.startsAt,
        status: item.status,
        reason: item.reason,
        doctor: item.doctorId?.userId?.name ?? ''
      })),
      visits: visits.map((item) => ({
        _id: item.id,
        visitDate: item.visitDate,
        diagnosis: item.diagnosis,
        diagnosisStatus: item.diagnosisStatus,
        symptoms: item.symptoms,
        findings: item.findings,
        treatmentPlan: item.treatmentPlan,
        followUpDate: item.followUpDate,
        status: item.status,
        doctor: item.doctorId?.userId?.name ?? ''
      })),
      labOrders: labOrders.map((item) => ({
        _id: item.id,
        createdAt: item.createdAt,
        testName: item.testName,
        specimen: item.specimen,
        status: item.status,
        result: item.result,
        verifiedBy: item.verifiedBy?.name ?? ''
      })),
      prescriptions: prescriptions.map((item) => ({
        _id: item.id,
        version: item.version,
        status: item.status,
        createdAt: item.createdAt,
        finalizedAt: item.finalizedAt,
        clinicalNotes: item.clinicalNotes,
        items: item.items.map((line) => ({
          medicineName: line.medicineName,
          strength: line.strength,
          formulation: line.formulation,
          dose: line.dose,
          route: line.route,
          frequency: line.frequency,
          duration: line.duration,
          quantity: line.quantity,
          instructions: line.instructions
        }))
      })),
      admissions: admissions.map((item) => ({
        _id: item.id,
        admissionNumber: item.admissionNumber,
        admittedAt: item.admittedAt,
        dischargedAt: item.dischargedAt,
        status: item.status,
        reason: item.reason,
        dischargeSummary: item.dischargeSummary,
        ward: item.bedId?.ward ?? '',
        bed: item.bedId?.bedNumber ?? ''
      })),
      observations: observations.map((item) => ({
        _id: item.id,
        observedAt: item.observedAt,
        vitals: item.vitals,
        note: item.note,
        recordedBy: item.recordedBy?.name ?? ''
      }))
    });
  })
);

router.get(
  '/:id',
  authorize('admin', 'doctor', 'receptionist', 'nurse'),
  asyncHandler(async (req, res) => {
    const patient = await Patient.findOne({ _id: req.params.id, isActive: true });
    if (!patient) {
      throw new HttpError(404, 'Patient not found');
    }
    res.json(patient);
  })
);

router.patch(
  '/:id',
  authorize('admin', 'receptionist'),
  validate(patientSchema.partial()),
  asyncHandler(async (req, res) => {
    const patient = await Patient.findOneAndUpdate(
      { _id: req.params.id, isActive: true },
      { ...req.body, updatedBy: req.user.id },
      { new: true, runValidators: true }
    );
    if (!patient) {
      throw new HttpError(404, 'Patient not found');
    }
    await recordAudit(req, {
      action: 'patient.updated',
      resourceType: 'patient',
      resourceId: patient.id,
      metadata: { changedFields: Object.keys(req.body) }
    });
    res.json(patient);
  })
);

export default router;
