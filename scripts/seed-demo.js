import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { env } from '../src/config/env.js';
import { Bed } from '../src/models/bed.js';
import { Department } from '../src/models/department.js';
import { Doctor } from '../src/models/doctor.js';
import { DoctorSchedule } from '../src/models/doctor-schedule.js';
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
  { name: 'Demo Billing Staff', email: 'billing.demo@example.test', roles: ['billing_staff'] },
  { name: 'Portal Demo Patient', email: 'patient.demo@example.test', roles: ['patient'] }
];

try {
  await mongoose.connect(env.MONGODB_URI);
  const passwordHash = await bcrypt.hash(demoPassword, 12);
  const department = await Department.findOneAndUpdate(
    { code: 'DEMO' },
    { $setOnInsert: { name: 'Demo Department', code: 'DEMO', description: 'Synthetic local development data' } },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
  );
  const seededUsers = await Promise.all(users.map(({ name, email, roles }) =>
    User.findOneAndUpdate(
      { email },
      { $setOnInsert: { name, email, roles, departmentId: roles.includes('doctor') ? department.id : null, passwordHash } },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    )
  ));
  const doctorUser = seededUsers.find((user) => user.roles.includes('doctor'));
  const adminUser = seededUsers.find((user) => user.roles.includes('admin'));
  const patientUser = seededUsers.find((user) => user.roles.includes('patient'));
  if (!doctorUser || !adminUser || !patientUser) throw new Error('Unable to create demo accounts');

  const doctor = await Doctor.findOneAndUpdate(
    { userId: doctorUser.id },
    { $setOnInsert: { userId: doctorUser.id, departmentId: department.id, specialty: 'General practice', qualifications: [], consultationFee: 0 } },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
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
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
  );
  const portalPatient = await Patient.findOneAndUpdate(
    { patientNumber: 'PAT-DEMO-PORTAL-0001' },
    { $setOnInsert: {
      patientNumber: 'PAT-DEMO-PORTAL-0001',
      name: patientUser.name,
      gender: 'unspecified',
      mobile: '0000000001',
      email: patientUser.email,
      address: '',
      allergies: [],
      medicalHistory: [],
      isActive: true,
      userId: patientUser.id,
      createdBy: adminUser.id,
      updatedBy: adminUser.id
    } },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
  );
  if (portalPatient.userId?.toString() !== patientUser.id) {
    throw new Error('The demo patient record is linked to a different account');
  }

  const today = new Date();
  const effectiveFrom = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  for (const dayOfWeek of [1, 2, 3, 4, 5]) {
    await DoctorSchedule.findOneAndUpdate(
      { doctorId: doctor.id, dayOfWeek, startTime: '09:00' },
      { $setOnInsert: {
        doctorId: doctor.id,
        dayOfWeek,
        startTime: '09:00',
        endTime: '17:00',
        timeZone: 'UTC',
        slotDurationMinutes: 30,
        capacity: 1,
        effectiveFrom,
        effectiveTo: null,
        unavailableDates: []
      } },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    );
  }
  await Bed.findOneAndUpdate(
    { ward: 'Demo Ward', room: 'D-01', bedNumber: '1' },
    { $setOnInsert: { ward: 'Demo Ward', room: 'D-01', bedNumber: '1' } },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
  );

  console.log('Local demo data is ready:');
  console.log(`  admin.demo@example.test (${adminUser.id})`);
  console.log(`  doctor.demo@example.test (${doctorUser.id}; profile ${doctor.id})`);
  console.log(`  patient.demo@example.test (${patientUser.id}; portal patient ${portalPatient.id})`);
  console.log('  nurse.demo@example.test');
  console.log('  receptionist.demo@example.test');
  console.log('  lab.demo@example.test');
  console.log('  pharmacist.demo@example.test');
  console.log('  billing.demo@example.test');
  console.log('Use DEMO_PASSWORD to sign in. No clinical records or approved catalogues were fabricated.');
} finally {
  await mongoose.disconnect();
}
