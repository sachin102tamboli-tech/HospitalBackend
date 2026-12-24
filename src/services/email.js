import nodemailer from 'nodemailer';
import { env } from '../config/env.js';
import { HttpError } from '../utils/http-error.js';

export function isEmailConfigured() {
  return Boolean(env.SMTP_HOST && env.SMTP_FROM);
}

export async function sendPasswordResetCode(email, code) {
  if (!isEmailConfigured()) {
    throw new HttpError(503, 'Email password reset is not configured on this server');
  }
  const transporter = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_SECURE,
    ...(env.SMTP_USER ? { auth: { user: env.SMTP_USER, pass: env.SMTP_PASSWORD } } : {})
  });
  await transporter.sendMail({
    from: env.SMTP_FROM,
    to: email,
    subject: 'Hospital account password reset code',
    text: `Your password reset code is ${code}. It expires in 10 minutes. If you did not request this, ignore this message.`
  });
}
