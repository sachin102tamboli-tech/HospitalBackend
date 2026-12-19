import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import rateLimit from 'express-rate-limit';
import { User } from '../models/user.js';
import { env } from '../config/env.js';
import { authenticate } from '../middleware/authenticate.js';
import { validate } from '../middleware/validate.js';
import { loginSchema } from '../validation/schemas.js';
import { asyncHandler } from '../utils/async-handler.js';
import { HttpError } from '../utils/http-error.js';
import { recordAudit } from '../services/audit.js';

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
        roles: user.roles
      }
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
