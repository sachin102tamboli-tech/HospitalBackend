import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { Router } from 'express';
import mongoose from 'mongoose';
import multer from 'multer';
import { Patient } from '../models/patient.js';
import { PatientDocument } from '../models/patient-document.js';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { asyncHandler } from '../utils/async-handler.js';
import { assertObjectId } from '../utils/domain.js';
import { HttpError } from '../utils/http-error.js';
import { recordAudit } from '../services/audit.js';

const router = Router({ mergeParams: true });
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 }
});
const allowedTypes = new Set(['application/pdf', 'image/jpeg', 'image/png']);

router.use(authenticate);

function safeFileName(value) {
  return path.basename(value).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 180) || 'patient-document';
}

function hasExpectedSignature(file) {
  if (file.mimetype === 'application/pdf') return file.buffer.subarray(0, 5).toString('ascii') === '%PDF-';
  if (file.mimetype === 'image/png') return file.buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (file.mimetype === 'image/jpeg') {
    return file.buffer.length >= 3 &&
      file.buffer[0] === 0xff && file.buffer[1] === 0xd8 && file.buffer[2] === 0xff;
  }
  return false;
}

function getBucket() {
  if (!mongoose.connection.db) throw new HttpError(503, 'Document storage is unavailable');
  return new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'patientDocuments' });
}

async function requirePatient(patientId) {
  assertObjectId(patientId, 'Patient ID');
  const patient = await Patient.findOne({ _id: patientId, isActive: true });
  if (!patient) throw new HttpError(404, 'Patient not found');
  return patient;
}

router.get(
  '/',
  authorize('admin', 'doctor', 'receptionist', 'nurse', 'radiology_technician', 'radiologist'),
  asyncHandler(async (req, res) => {
    const patient = await requirePatient(req.params.patientId);
    const items = await PatientDocument.find({ patientId: patient.id })
      .populate('uploadedBy', 'name')
      .sort({ createdAt: -1 })
      .limit(200);
    await recordAudit(req, {
      action: 'patient.documents_viewed',
      resourceType: 'patient',
      resourceId: patient.id
    });
    res.set('Cache-Control', 'private, no-store');
    res.json({
      items: items.map((item) => ({
        _id: item.id,
        originalName: item.originalName,
        contentType: item.contentType,
        size: item.size,
        description: item.description,
        uploadedBy: item.uploadedBy?.name ?? '',
        createdAt: item.createdAt
      }))
    });
  })
);

router.post(
  '/',
  authorize('admin', 'doctor', 'receptionist', 'nurse', 'radiology_technician', 'radiologist'),
  upload.single('file'),
  asyncHandler(async (req, res) => {
    const patient = await requirePatient(req.params.patientId);
    const file = req.file;
    if (!file || !allowedTypes.has(file.mimetype) || !hasExpectedSignature(file)) {
      throw new HttpError(400, 'Upload a valid PDF, JPEG, or PNG document');
    }
    const description = typeof req.body.description === 'string'
      ? req.body.description.trim().slice(0, 500)
      : '';
    const fileName = `${randomUUID()}-${safeFileName(file.originalname)}`;
    const bucket = getBucket();
    const stream = bucket.openUploadStream(fileName, {
      contentType: file.mimetype,
      metadata: { patientId: patient.id.toString() }
    });
    const fileId = await new Promise((resolve, reject) => {
      stream.once('error', reject);
      stream.once('finish', () => resolve(stream.id));
      stream.end(file.buffer);
    });
    let document;
    try {
      document = await PatientDocument.create({
        patientId: patient.id,
        fileId,
        originalName: safeFileName(file.originalname),
        contentType: file.mimetype,
        size: file.size,
        description,
        uploadedBy: req.user.id
      });
    } catch (error) {
      await bucket.delete(fileId);
      throw error;
    }
    await recordAudit(req, {
      action: 'patient.document_uploaded',
      resourceType: 'patient_document',
      resourceId: document.id,
      metadata: { patientId: patient.id, contentType: document.contentType, size: document.size }
    });
    res.status(201).json({
      document: {
        _id: document.id,
        originalName: document.originalName,
        contentType: document.contentType,
        size: document.size,
        description: document.description,
        createdAt: document.createdAt
      }
    });
  })
);

router.get(
  '/:documentId',
  authorize('admin', 'doctor', 'receptionist', 'nurse', 'radiology_technician', 'radiologist'),
  asyncHandler(async (req, res, next) => {
    const patient = await requirePatient(req.params.patientId);
    assertObjectId(req.params.documentId, 'Document ID');
    const document = await PatientDocument.findOne({
      _id: req.params.documentId,
      patientId: patient.id
    });
    if (!document) throw new HttpError(404, 'Patient document not found');
    await recordAudit(req, {
      action: 'patient.document_downloaded',
      resourceType: 'patient_document',
      resourceId: document.id
    });
    res.set({
      'Cache-Control': 'private, no-store',
      'Content-Type': document.contentType,
      'Content-Disposition': `attachment; filename="${document.originalName}"; filename*=UTF-8''${encodeURIComponent(document.originalName)}`,
      'X-Content-Type-Options': 'nosniff'
    });
    const stream = getBucket().openDownloadStream(document.fileId);
    stream.once('error', (error) => {
      if (res.headersSent) res.destroy(error);
      else next(error);
    });
    stream.pipe(res);
  })
);

router.delete(
  '/:documentId',
  authorize('admin', 'doctor'),
  asyncHandler(async (req, res) => {
    const patient = await requirePatient(req.params.patientId);
    assertObjectId(req.params.documentId, 'Document ID');
    const document = await PatientDocument.findOneAndDelete({
      _id: req.params.documentId,
      patientId: patient.id
    });
    if (!document) throw new HttpError(404, 'Patient document not found');
    await getBucket().delete(document.fileId);
    await recordAudit(req, {
      action: 'patient.document_deleted',
      resourceType: 'patient_document',
      resourceId: document.id,
      metadata: { patientId: patient.id }
    });
    res.status(204).end();
  })
);

export default router;
