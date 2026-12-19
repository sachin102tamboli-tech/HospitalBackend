import { z } from 'zod';
import { USER_ROLES } from '../models/user.js';
import { APPOINTMENT_STATUSES } from '../models/appointment.js';

const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Must be a valid ID');

export const loginSchema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(1).max(72).refine((value) => Buffer.byteLength(value, 'utf8') <= 72, 'Password must be at most 72 bytes')
});

const newPassword = z.string()
  .min(12)
  .max(72)
  .refine((value) => Buffer.byteLength(value, 'utf8') <= 72, 'Password must be at most 72 bytes');

export const createUserSchema = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.string().email().max(254),
  password: newPassword,
  roles: z.array(z.enum(USER_ROLES)).min(1),
  departmentId: objectId.optional()
});

export const patientSchema = z.object({
  name: z.string().trim().min(1).max(120),
  dateOfBirth: z.coerce.date().nullable().optional(),
  gender: z.enum(['female', 'male', 'other', 'unspecified']).optional(),
  mobile: z.string().trim().max(30).optional(),
  email: z.union([z.string().email().max(254), z.literal('')]).optional(),
  address: z.string().trim().max(500).optional(),
  emergencyContact: z.object({
    name: z.string().trim().max(120).optional(),
    mobile: z.string().trim().max(30).optional(),
    relationship: z.string().trim().max(80).optional()
  }).optional(),
  allergies: z.array(z.string().trim().min(1).max(200)).max(100).optional(),
  medicalHistory: z.array(z.string().trim().min(1).max(500)).max(100).optional(),
  isActive: z.boolean().optional()
});

export const createPatientSchema = patientSchema.extend({
  confirmDuplicate: z.boolean().optional()
});

export const createDoctorSchema = z.object({
  userId: objectId,
  departmentId: objectId.nullable().optional(),
  specialty: z.string().trim().max(120).optional(),
  qualifications: z.array(z.string().trim().min(1).max(120)).max(30).optional(),
  consultationFee: z.number().min(0).optional(),
  isActive: z.boolean().optional()
});

export const updateDoctorSchema = createDoctorSchema.omit({ userId: true }).partial();

export const appointmentSchema = z.object({
  patientId: objectId,
  doctorId: objectId,
  startsAt: z.coerce.date(),
  reason: z.string().trim().max(500).optional()
});

export const appointmentStatusSchema = z.object({
  status: z.enum(APPOINTMENT_STATUSES)
});
