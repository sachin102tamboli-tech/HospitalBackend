import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { env } from '../src/config/env.js';
import { Bed } from '../src/models/bed.js';
import { Department } from '../src/models/department.js';
import { Doctor } from '../src/models/doctor.js';
import { Patient } from '../src/models/patient.js';
import { User } from '../src/models/user.js';

if (env.NODE_ENV !== 'development') {
  throw new Error('Demo seeding is allowed only when NODE_ENV=development');
}

const databaseUrl = new URL(env.MONGODB_URI);
const host = databaseUrl.hostname.replace(/^\[|\]$/g, '');
if (!['localhost', '127.0.0.1', '::1'].includes(host)) {
  throw new Error('Demo seeding requires a loopback MongoDB host; remote databases are not allowed');
}

const demoPassword = process.env.DEMO_PASSWORD;
if (!demoPassword || demoPassword.length < 12 || Buffer.byteLength(demoPassword, 'utf8') > 72) {
  throw new Error('Set DEMO_PASSWORD to a local-only password of 12 to 72 bytes');
}

const users = [
  { name: 'Demo Administrator', email: 'admin.demo@example.test', roles: ['admin'] },
  { name: 'Demo Doctor', email: 'doctor.demo@example.test', roles: ['doctor'] },
  { name: 'Demo Nurse', email: 'nurse.demo@example.test', roles: ['nurse'] },
  { name: 'Demo Receptionist', email: 'receptionist.demo@example.test', roles: ['receptionist'] },
  { name: 'Demo Lab Technician', email: 'lab.demo@example.test', roles: ['lab_technician'] },
  { name: 'Demo Pharmacist', email: 'pharmacist.demo@example.test', roles: ['pharmacist'] },
  { name: 'Demo Billing Staff', email: 'billing.demo@example.test', roles: ['billing_staff'] }
];

try {
  await mongoose.connect(env.MONGODB_URI);
  const passwordHash = await bcrypt.hash(demoPassword, 12);
  const department = await Department.findOneAndUpdate(
    { code: 'DEMO' },
    { $setOnInsert: { name: 'Demo Department', code: 'DEMO', description: 'Synthetic local development data' } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  const seededUsers = await Promise.all(users.map(({ name, email, roles }) =>
    User.findOneAndUpdate(
      { email },
      { $setOnInsert: { name, email, roles, departmentId: roles.includes('doctor') ? department.id : null, passwordHash } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    )
  ));
  const doctorUser = seededUsers.find((user) => user.roles.includes('doctor'));
  const adminUser = seededUsers.find((user) => user.roles.includes('admin'));
  if (!doctorUser || !adminUser) throw new Error('Unable to create demo staff accounts');

  const doctor = await Doctor.findOneAndUpdate(
    { userId: doctorUser.id },
    { $setOnInsert: { userId: doctorUser.id, departmentId: department.id, specialty: 'General practice', qualifications: [], consultationFee: 0 } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  await Patient.findOneAndUpdate(
    { patientNumber: 'PAT-DEMO-0001' },
    { $setOnInsert: {
      patientNumber: 'PAT-DEMO-0001',
      name: 'Sample Patient',
      gender: 'unspecified',
      mobile: '0000000000',
      email: 'patient.demo@example.test',
      allergies: [],
      medicalHistory: [],
      createdBy: adminUser.id,
      updatedBy: adminUser.id
    } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  await Bed.findOneAndUpdate(
    { ward: 'Demo Ward', room: 'D-01', bedNumber: '1' },
    { $setOnInsert: { ward: 'Demo Ward', room: 'D-01', bedNumber: '1' } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );

  console.log('Local demo data is ready:');
  console.log(`  admin.demo@example.test (${adminUser.id})`);
  console.log(`  doctor.demo@example.test (${doctorUser.id}; profile ${doctor.id})`);
  console.log('  nurse.demo@example.test');
  console.log('  receptionist.demo@example.test');
  console.log('  lab.demo@example.test');
  console.log('  pharmacist.demo@example.test');
  console.log('  billing.demo@example.test');
  console.log('Use DEMO_PASSWORD to sign in. No clinical records or approved catalogues were fabricated.');
} finally {
  await mongoose.disconnect();
}
