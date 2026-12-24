import { Router } from 'express';
import { Appointment } from '../models/appointment.js';
import { Doctor } from '../models/doctor.js';
import { Patient } from '../models/patient.js';
import { Prescription } from '../models/prescription.js';
import { Visit } from '../models/visit.js';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { validate } from '../middleware/validate.js';
import { visitSchema } from '../validation/schemas.js';
import { asyncHandler } from '../utils/async-handler.js';
import { assertObjectId, formatVisit } from '../utils/domain.js';
import { HttpError } from '../utils/http-error.js';
import { recordAudit } from '../services/audit.js';

const router = Router();
router.use(authenticate);

async function populatedVisit(id) {
  return Visit.findById(id)
    .populate('patientId', 'patientNumber name mobile allergies medicalHistory')
    .populate({ path: 'doctorId', populate: { path: 'userId', select: 'name' } })
    .populate('appointmentId');
}

router.get(
  '/',
  authorize('admin', 'doctor', 'nurse'),
  asyncHandler(async (req, res) => {
    const filter = {};
    if (req.query.patientId) {
      assertObjectId(req.query.patientId, 'Patient ID');
      filter.patientId = req.query.patientId;
    }
    if (req.query.status) filter.status = req.query.status;
    if (req.user.roles.includes('doctor') && !req.user.roles.includes('admin')) {
      const doctor = await Doctor.findOne({ userId: req.user.id });
      if (!doctor) throw new HttpError(403, 'No doctor profile is linked to this account');
      filter.doctorId = doctor.id;
    }
    const visits = await Visit.find(filter)
      .populate('patientId', 'patientNumber name mobile allergies')
      .populate({ path: 'doctorId', populate: { path: 'userId', select: 'name' } })
      .populate('appointmentId')
      .sort({ visitDate: -1 })
      .limit(200);
    const items = await Promise.all(visits.map(async (visit) => {
      const latest = await Prescription.findOne({ visitId: visit.id })
        .sort({ version: -1 })
        .select('items version status');
      const formattedVisit = formatVisit(visit);
      return {
        ...formattedVisit,
        patient: {
          ...formattedVisit.patient,
          allergies: visit.patientId?.allergies ?? []
        },
        prescription: latest?.items.map((item) => ({
          medication: item.medicineName,
          dosage: item.dose,
          frequency: item.frequency,
          duration: item.duration
        })) ?? [],
        prescriptionVersion: latest?.version ?? null
      };
    }));
    res.json({ items });
  })
);

router.get(
  '/:id',
  authorize('admin', 'doctor', 'nurse'),
  asyncHandler(async (req, res) => {
    assertObjectId(req.params.id, 'Visit ID');
    const visit = await populatedVisit(req.params.id);
    if (!visit) throw new HttpError(404, 'Visit not found');
    res.json({ visit: formatVisit(visit), patient: visit.patientId });
  })
);

router.post(
  '/',
  authorize('admin', 'doctor'),
  validate(visitSchema),
  asyncHandler(async (req, res) => {
    const patient = await Patient.findOne({ _id: req.body.patientId, isActive: true });
    if (!patient) throw new HttpError(400, 'An active patient is required');

    let doctor;
    if (req.user.roles.includes('doctor') && !req.user.roles.includes('admin')) {
      doctor = await Doctor.findOne({ userId: req.user.id, isActive: true });
      if (req.body.doctorId && doctor?.id !== req.body.doctorId) {
        throw new HttpError(403, 'Doctors can only create visits under their own profile');
      }
    } else {
      doctor = await Doctor.findOne({ _id: req.body.doctorId, isActive: true });
    }
    if (!doctor) throw new HttpError(400, 'An active doctor is required');

    if (req.body.appointmentId) {
      const appointment = await Appointment.findOne({
        _id: req.body.appointmentId,
        patientId: patient.id,
        doctorId: doctor.id,
        status: { $in: ['checked_in', 'in_consultation'] }
      });
      if (!appointment) throw new HttpError(400, 'The linked appointment must be checked in for this patient and doctor');
    }

    const visit = await Visit.create({
      ...req.body,
      patientId: patient.id,
      doctorId: doctor.id,
      createdBy: req.user.id
    });
    await recordAudit(req, {
      action: 'visit.created',
      resourceType: 'visit',
      resourceId: visit.id
    });
    res.status(201).json({ visit: formatVisit(await populatedVisit(visit.id)) });
  })
);

router.patch(
  '/:id',
  authorize('admin', 'doctor'),
  validate(visitSchema.partial()),
  asyncHandler(async (req, res) => {
    assertObjectId(req.params.id, 'Visit ID');
    const visit = await Visit.findById(req.params.id);
    if (!visit) throw new HttpError(404, 'Visit not found');
    if (visit.status !== 'open') throw new HttpError(409, 'Completed visits are read-only');
    if (req.user.roles.includes('doctor') && !req.user.roles.includes('admin')) {
      const doctor = await Doctor.findOne({ userId: req.user.id });
      if (!doctor || visit.doctorId.toString() !== doctor.id) {
        throw new HttpError(403, 'Doctors can only update their own visits');
      }
    }
    Object.assign(visit, req.body);
    await visit.save();
    await recordAudit(req, {
      action: 'visit.updated',
      resourceType: 'visit',
      resourceId: visit.id
    });
    res.json({ visit: formatVisit(await populatedVisit(visit.id)) });
  })
);

router.patch(
  '/:id/status',
  authorize('admin', 'doctor'),
  asyncHandler(async (req, res) => {
    assertObjectId(req.params.id, 'Visit ID');
    if (req.body?.status !== 'completed') {
      throw new HttpError(400, 'Visit status can only be changed to completed');
    }
    const visit = await Visit.findById(req.params.id);
    if (!visit) throw new HttpError(404, 'Visit not found');
    if (visit.status !== 'open') throw new HttpError(409, 'Visit is already completed');
    if (req.user.roles.includes('doctor') && !req.user.roles.includes('admin')) {
      const doctor = await Doctor.findOne({ userId: req.user.id });
      if (!doctor || visit.doctorId.toString() !== doctor.id) {
        throw new HttpError(403, 'Doctors can only complete their own visits');
      }
    }
    visit.status = 'completed';
    visit.completedAt = new Date();
    visit.completedBy = req.user.id;
    await visit.save();
    await recordAudit(req, {
      action: 'visit.completed',
      resourceType: 'visit',
      resourceId: visit.id
    });
    res.json({ visit: formatVisit(await populatedVisit(visit.id)) });
  })
);

export default router;
