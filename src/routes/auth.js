import { Router } from 'express';
import { randomInt } from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import rateLimit from 'express-rate-limit';
import { User } from '../models/user.js';
import { Patient } from '../models/patient.js';
import { env } from '../config/env.js';
import { authenticate } from '../middleware/authenticate.js';
import { validate } from '../middleware/validate.js';
import {
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  resetPasswordSchema,
  patientSignupSchema
} from '../validation/schemas.js';
import { asyncHandler } from '../utils/async-handler.js';
import { HttpError } from '../utils/http-error.js';
import { recordAudit } from '../services/audit.js';
import { sendPasswordResetCode } from '../services/email.js';
import { runTransaction } from '../utils/transactions.js';

const router = Router();
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many login attempts. Try again later.' }
});
const authApiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 60,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many authentication requests. Try again later.' }
});
const resetLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many password reset requests. Try again later.' }
});

router.post(
  '/login',
  loginLimiter,
  validate(loginSchema),
  asyncHandler(async (req, res) => {
    const email = req.body.email.toLowerCase();
    const user = await User.findOne({ email }).select('+passwordHash +tokenVersion');
    const passwordMatches = user ? await bcrypt.compare(req.body.password, user.passwordHash) : false;

    if (!user || !passwordMatches || !user.isActive) {
      await recordAudit(req, { action: 'auth.login_failed', resourceType: 'user' });
      throw new HttpError(401, 'Invalid email or password');
    }

    await recordAudit(req, {
      actorId: user.id,
      action: 'auth.login_succeeded',
      resourceType: 'user',
      resourceId: user.id
    });
    const patient = user.roles.includes('patient')
      ? await Patient.findOne({ userId: user.id, isActive: true }).select('_id')
      : null;
    if (user.roles.includes('patient') && !patient) {
      throw new HttpError(403, 'This patient account is not linked to a patient record');
    }
    const accessToken = jwt.sign(
      { tokenVersion: user.tokenVersion },
      env.JWT_SECRET,
      { subject: user.id, expiresIn: '15m', algorithm: 'HS256' }
    );

    res.json({
      accessToken,
      tokenType: 'Bearer',
      expiresIn: 900,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        roles: user.roles,
        ...(patient ? { patientId: patient.id } : {})
      }
    });
  })
);

router.post(
  '/patient/signup',
  authApiLimiter,
  validate(patientSignupSchema),
  asyncHandler(async (req, res) => {
    const email = req.body.email.toLowerCase();
    if (await User.findOne({ email }).select('_id')) {
      throw new HttpError(409, 'An account already exists for this email');
    }
    if (await Patient.findOne({ email, isActive: true }).select('_id')) {
      throw new HttpError(409, 'A patient record already exists for this email. Contact the hospital to link the account.');
    }
    if (req.body.mobile) {
      const duplicate = await Patient.findOne({ mobile: req.body.mobile, isActive: true }).select('_id');
      if (duplicate) {
        throw new HttpError(409, 'A patient record already exists with this mobile number. Contact the hospital to link the account.');
      }
    }

    const passwordHash = await bcrypt.hash(req.body.password, 12);
    const { patient } = await runTransaction(async (session) => {
      const [user] = await User.create([{
        name: req.body.name,
        email,
        passwordHash,
        roles: ['patient'],
        isActive: true
      }], { session });
      const [patient] = await Patient.create([{
        name: req.body.name,
        dateOfBirth: req.body.dateOfBirth ?? null,
        gender: req.body.gender ?? 'unspecified',
        mobile: req.body.mobile,
        email,
        address: req.body.address ?? '',
        isActive: true,
        userId: user.id,
        createdBy: user.id,
        updatedBy: user.id
      }], { session });
      return { patient };
    });

    await recordAudit(req, {
      action: 'patient.account_created',
      resourceType: 'patient',
      resourceId: patient.id,
      metadata: { email }
    });
    res.status(201).json({
      message: 'Patient account created',
      patientId: patient.id,
      patientNumber: patient.patientNumber
    });
  })
);

router.post(
  '/logout',
  authApiLimiter,
  authenticate,
  asyncHandler(async (req, res) => {
    await User.updateOne({ _id: req.user.id }, { $inc: { tokenVersion: 1 } });
    await recordAudit(req, {
      action: 'auth.logout',
      resourceType: 'user',
      resourceId: req.user.id
    });
    res.status(204).end();
  })
);

router.post(
  '/change-password',
  authApiLimiter,
  authenticate,
  validate(changePasswordSchema),
  asyncHandler(async (req, res) => {
    const user = await User.findById(req.user.id).select('+passwordHash +tokenVersion');
    if (!user) throw new HttpError(401, 'Authentication required');
    if (!await bcrypt.compare(req.body.currentPassword, user.passwordHash)) {
      throw new HttpError(400, 'Current password is incorrect');
    }
    if (await bcrypt.compare(req.body.newPassword, user.passwordHash)) {
      throw new HttpError(400, 'Choose a password different from your current password');
    }
    user.passwordHash = await bcrypt.hash(req.body.newPassword, 12);
    user.tokenVersion += 1;
    await user.save();
    await recordAudit(req, {
      actorId: user.id,
      action: 'auth.password_changed',
      resourceType: 'user',
      resourceId: user.id
    });
    const accessToken = jwt.sign(
      { tokenVersion: user.tokenVersion },
      env.JWT_SECRET,
      { subject: user.id, expiresIn: '15m', algorithm: 'HS256' }
    );
    res.json({ accessToken, tokenType: 'Bearer', expiresIn: 900 });
  })
);

router.post(
  '/forgot-password',
  resetLimiter,
  authApiLimiter,
  validate(forgotPasswordSchema),
  asyncHandler(async (req, res) => {
    const email = req.body.email.toLowerCase();
    const user = await User.findOne({ email, isActive: true });
    if (user) {
      const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
      const codeHash = await bcrypt.hash(code, 12);
      await User.updateOne(
        { _id: user.id },
        {
          $set: {
            passwordResetCodeHash: codeHash,
            passwordResetExpiresAt: new Date(Date.now() + 10 * 60 * 1000),
            passwordResetAttempts: 0
          }
        }
      );
      try {
        await sendPasswordResetCode(email, code);
      } catch (error) {
        await User.updateOne(
          { _id: user.id, passwordResetCodeHash: codeHash },
          { $unset: { passwordResetCodeHash: 1, passwordResetExpiresAt: 1 }, $set: { passwordResetAttempts: 0 } }
        );
        if (error instanceof HttpError) throw error;
        console.error('Password reset email delivery failed', { name: error?.name, code: error?.code });
        throw new HttpError(503, 'Unable to send the reset code. Try again later');
      }
      await recordAudit(req, {
        actorId: user.id,
        action: 'auth.password_reset_requested',
        resourceType: 'user',
        resourceId: user.id
      });
    } else if (!env.SMTP_HOST || !env.SMTP_FROM) {
      throw new HttpError(503, 'Email password reset is not configured on this server');
    }
    res.status(202).json({
      message: 'If an active account matches that email, a reset code has been sent.'
    });
  })
);

router.post(
  '/reset-password',
  resetLimiter,
  authApiLimiter,
  validate(resetPasswordSchema),
  asyncHandler(async (req, res) => {
    const user = await User.findOne({
      email: req.body.email.toLowerCase(),
      isActive: true
    }).select('+passwordHash +passwordResetCodeHash +passwordResetExpiresAt +passwordResetAttempts +tokenVersion');
    if (!user || !user.passwordResetCodeHash || !user.passwordResetExpiresAt ||
        user.passwordResetExpiresAt <= new Date() || user.passwordResetAttempts >= 5) {
      throw new HttpError(400, 'The reset code is invalid or expired');
    }
    const codeMatches = await bcrypt.compare(req.body.code, user.passwordResetCodeHash);
    if (!codeMatches) {
      const attempts = user.passwordResetAttempts + 1;
      await User.updateOne(
        { _id: user.id, passwordResetCodeHash: user.passwordResetCodeHash },
        {
          $set: { passwordResetAttempts: attempts },
          ...(attempts >= 5 ? { $unset: { passwordResetCodeHash: 1, passwordResetExpiresAt: 1 } } : {})
        }
      );
      throw new HttpError(400, 'The reset code is invalid or expired');
    }
    if (await bcrypt.compare(req.body.newPassword, user.passwordHash)) {
      throw new HttpError(400, 'Choose a password different from your current password');
    }
    const passwordHash = await bcrypt.hash(req.body.newPassword, 12);
    const updated = await User.updateOne(
      { _id: user.id, passwordResetCodeHash: user.passwordResetCodeHash },
      {
        $set: { passwordHash, passwordResetAttempts: 0 },
        $inc: { tokenVersion: 1 },
        $unset: { passwordResetCodeHash: 1, passwordResetExpiresAt: 1 }
      }
    );
    if (updated.modifiedCount !== 1) throw new HttpError(409, 'The reset code has already been used');
    await recordAudit(req, {
      actorId: user.id,
      action: 'auth.password_reset_completed',
      resourceType: 'user',
      resourceId: user.id
    });
    res.status(204).end();
  })
);

router.get('/me', authApiLimiter, authenticate, (req, res) => {
  res.json({
    id: req.user.id,
    name: req.user.name,
    email: req.user.email,
    roles: req.user.roles,
    departmentId: req.user.departmentId
  });
});

export default router;
