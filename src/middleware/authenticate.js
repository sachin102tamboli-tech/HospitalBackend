import jwt from 'jsonwebtoken';
import { User } from '../models/user.js';
import { env } from '../config/env.js';
import { HttpError } from '../utils/http-error.js';
import { asyncHandler } from '../utils/async-handler.js';

export const authenticate = asyncHandler(async (req, res, next) => {
  const authorization = req.get('authorization');
  const [scheme, token] = authorization?.split(' ') ?? [];

  if (scheme !== 'Bearer' || !token) {
    throw new HttpError(401, 'Authentication required');
  }

  let claims;
  try {
    claims = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] });
  } catch {
    throw new HttpError(401, 'Invalid or expired access token');
  }

  if (typeof claims === 'string' || typeof claims.sub !== 'string') {
    throw new HttpError(401, 'Invalid access token');
  }

  const user = await User.findById(claims.sub).select('+tokenVersion');
  if (!user || !user.isActive || user.tokenVersion !== claims.tokenVersion) {
    throw new HttpError(401, 'Invalid or revoked access token');
  }

  req.user = user;
  next();
});
