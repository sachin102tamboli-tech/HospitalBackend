import mongoose from 'mongoose';
import { HttpError } from '../utils/http-error.js';
import { env } from '../config/env.js';

export function errorHandler(error, req, res, next) {
  if (res.headersSent) {
    return next(error);
  }

  if (error?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Malformed JSON request body' });
  }

  if ([
    'MongoNetworkError',
    'MongoServerSelectionError',
    'MongooseServerSelectionError',
    'MongoTopologyClosedError'
  ].includes(error?.name)) {
    return res.status(503).json({ error: 'Database connection unavailable' });
  }

  if (error?.name === 'MulterError') {
    const message = error.code === 'LIMIT_FILE_SIZE'
      ? 'Uploaded file exceeds the 5 MB size limit'
      : 'The document upload request is invalid';
    return res.status(400).json({ error: message });
  }

  if (error instanceof mongoose.Error.ValidationError) {
    return res.status(400).json({
      error: 'Validation failed',
      details: Object.values(error.errors).map((item) => item.message)
    });
  }

  if (error instanceof mongoose.Error.CastError) {
    return res.status(400).json({ error: 'Invalid identifier' });
  }

  if (error?.code === 11000) {
    const isReservation = Object.hasOwn(error.keyPattern ?? {}, 'reservationKey');
    return res.status(409).json({
      error: isReservation ? 'The doctor already has an appointment at this time' : 'A record with this value already exists'
    });
  }

  if (error instanceof HttpError) {
    return res.status(error.status).json({ error: error.message });
  }

  if (env.NODE_ENV !== 'production') {
    console.error(error);
  }
  return res.status(500).json({ error: 'Internal server error' });
}
