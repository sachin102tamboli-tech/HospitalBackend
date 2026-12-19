import { Router } from 'express';
import { Patient } from '../models/patient.js';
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
