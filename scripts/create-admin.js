import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { env } from '../src/config/env.js';
import { User } from '../src/models/user.js';

const { ADMIN_NAME, ADMIN_EMAIL, ADMIN_PASSWORD } = process.env;

if (!ADMIN_NAME || !ADMIN_EMAIL || !ADMIN_PASSWORD || ADMIN_PASSWORD.length < 12 || Buffer.byteLength(ADMIN_PASSWORD, 'utf8') > 72) {
  throw new Error('Set ADMIN_NAME, ADMIN_EMAIL and an ADMIN_PASSWORD of 12 to 72 bytes');
}

try {
  await mongoose.connect(env.MONGODB_URI);
  const existingAdmin = await User.exists({ roles: 'admin' });
  if (existingAdmin) {
    throw new Error('An admin account already exists; use the authenticated user-management API');
  }

  const passwordHash = await bcrypt.hash(ADMIN_PASSWORD, 12);
  const user = await User.create({
    name: ADMIN_NAME,
    email: ADMIN_EMAIL,
    passwordHash,
    roles: ['admin']
  });
  console.log(`Initial administrator created: ${user.email}`);
} finally {
  await mongoose.disconnect();
}
