import { z } from 'zod';
import { USER_ROLES } from '../models/user.js';
import { APPOINTMENT_STATUSES } from '../models/appointment.js';
import { BED_ROOM_TYPES, BED_UNIT_TYPES } from '../models/bed.js';
import { IPD_CHARGE_CATEGORIES } from '../models/charge-master.js';

const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Must be a valid ID');

export const loginSchema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(1).max(72).refine((value) => Buffer.byteLength(value, 'utf8') <= 72, 'Password must be at most 72 bytes')
});

const newPassword = z.string()
  .min(12)
  .max(72)
  .refine((value) => Buffer.byteLength(value, 'utf8') <= 72, 'Password must be at most 72 bytes');

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(72),
  newPassword
});

export const forgotPasswordSchema = z.object({
  email: z.string().email().max(254)
});

export const resetPasswordSchema = z.object({
  email: z.string().email().max(254),
  code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit email code'),
  newPassword
});

export const patientSignupSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().email().max(254),
  password: newPassword,
  dateOfBirth: z.preprocess(
    (value) => value === '' ? undefined : value,
    z.coerce.date().optional()
  ),
  gender: z.enum(['female', 'male', 'other', 'unspecified']).optional(),
  mobile: z.string().trim().min(7).max(30),
  address: z.string().trim().max(500).optional(),
  agreeToTerms: z.literal(true, { error: 'Consent is required to create a patient account' })
});

export const createUserSchema = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.string().email().max(254),
  password: newPassword,
  roles: z.array(z.enum(USER_ROLES)).min(1),
  departmentId: objectId.optional(),
  doctorProfile: z.object({
    departmentId: objectId.nullable().optional(),
    specialty: z.string().trim().max(120).optional().default(''),
    qualifications: z.array(z.string().trim().min(1).max(120)).max(30).default([]),
    experience: z.number().int().min(0).max(80).default(0),
    profileImage: z.string().trim().max(2048).optional().default(''),
    consultationFee: z.number().min(0).max(100000000).default(0)
  }).optional()
}).superRefine((value, context) => {
  if (value.roles.includes('doctor') && !value.doctorProfile) {
    context.addIssue({
      code: 'custom',
      path: ['doctorProfile'],
      message: 'Doctor accounts require a doctor profile'
    });
  }
  if (!value.roles.includes('doctor') && value.doctorProfile) {
    context.addIssue({
      code: 'custom',
      path: ['doctorProfile'],
      message: 'Only doctor accounts can have a doctor profile'
    });
  }
});

export const userStatusSchema = z.object({
  isActive: z.boolean()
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
  experience: z.number().int().min(0).max(80).optional(),
  profileImage: z.string().trim().max(2048).optional(),
  consultationFee: z.number().min(0).optional(),
  isActive: z.boolean().optional()
});

export const updateDoctorSchema = createDoctorSchema.omit({ userId: true }).partial();

export const appointmentSchema = z.object({
  patientId: objectId.optional(),
  doctorId: objectId,
  startsAt: z.coerce.date(),
  reason: z.string().trim().max(500).optional()
});

export const appointmentStatusSchema = z.object({
  status: z.enum(APPOINTMENT_STATUSES)
});

export const appointmentRescheduleSchema = z.object({
  doctorId: objectId.optional(),
  startsAt: z.coerce.date(),
  reason: z.string().trim().max(500).optional()
});

const optionalText = (max) => z.string().trim().max(max).optional().default('');
const optionalDate = z.preprocess(
  (value) => value === null || value === '' ? undefined : value,
  z.coerce.date().optional()
);

export const departmentSchema = z.object({
  name: z.string().trim().min(1).max(120),
  code: z.string().trim().min(1).max(20),
  description: optionalText(500),
  isActive: z.boolean().optional()
});

export const scheduleSchema = z.object({
  doctorId: objectId,
  dayOfWeek: z.number().int().min(0).max(6),
  startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  endTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  timeZone: z.string().trim().min(1).max(80).refine((value) => {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: value });
      return true;
    } catch {
      return false;
    }
  }, 'timeZone must be a valid IANA timezone'),
  slotDurationMinutes: z.number().int().min(5).max(240),
  capacity: z.number().int().min(1).max(100).default(1),
  effectiveFrom: z.coerce.date(),
  effectiveTo: optionalDate
});

export const visitSchema = z.object({
  patientId: objectId,
  doctorId: objectId.optional(),
  appointmentId: objectId.nullable().optional(),
  visitDate: z.coerce.date().optional(),
  chiefComplaint: optionalText(2000),
  symptoms: optionalText(3000),
  medicalHistorySummary: optionalText(3000),
  vitals: z.object({
    bloodPressure: optionalText(40),
    pulse: optionalText(40),
    temperature: optionalText(40),
    respiratoryRate: optionalText(40),
    oxygenSaturation: optionalText(40),
    weight: optionalText(40)
  }).optional(),
  findings: optionalText(5000),
  diagnosis: z.string().trim().min(1).max(2000),
  diagnosisStatus: z.enum(['provisional', 'final']).optional(),
  treatmentPlan: optionalText(5000),
  followUpDate: optionalDate
});

const prescriptionItemSchema = z.object({
  medicineId: objectId,
  strength: z.string().trim().min(1).max(80),
  formulation: z.string().trim().min(1).max(80),
  dose: z.string().trim().min(1).max(120),
  route: z.string().trim().min(1).max(80),
  frequency: z.string().trim().min(1).max(120),
  duration: z.string().trim().min(1).max(120),
  quantity: z.number().int().min(1).max(10000),
  instructions: optionalText(1000)
});

export const prescriptionSchema = z.object({
  items: z.array(prescriptionItemSchema).min(1).max(50),
  clinicalNotes: optionalText(2000)
});

export const labOrderSchema = z.object({
  patientId: objectId,
  visitId: objectId.nullable().optional(),
  appointmentId: objectId.nullable().optional(),
  labTestId: objectId.optional(),
  testName: z.string().trim().min(2).max(120).optional(),
  specimen: optionalText(120),
  priority: z.enum(['routine', 'urgent']).default('routine'),
  notes: optionalText(2000)
}).refine((value) => value.labTestId || value.testName, 'Select a test catalogue entry or enter a test name');

export const labOrderUpdateSchema = z.object({
  status: z.enum(['collected', 'processing', 'completed', 'cancelled']).optional(),
  result: z.string().trim().max(5000).optional(),
  resultUnits: z.string().trim().max(80).optional(),
  referenceRange: z.string().trim().max(200).optional(),
  notes: z.string().trim().max(2000).optional()
}).refine((value) => Object.keys(value).length > 0, 'At least one field is required');

export const labTestSchema = z.object({
  code: z.string().trim().min(1).max(30),
  name: z.string().trim().min(2).max(120),
  specimen: optionalText(120),
  units: optionalText(80),
  referenceRange: optionalText(200),
  price: z.number().min(0).max(100000000).default(0),
  isActive: z.boolean().optional()
});

export const medicineSchema = z.object({
  name: z.string().trim().min(1).max(120),
  activeIngredient: optionalText(120),
  strengths: z.array(z.object({
    strength: z.string().trim().min(1).max(80),
    formulation: z.string().trim().min(1).max(80),
    route: z.string().trim().min(1).max(80)
  })).max(100).default([]),
  safetyInformation: optionalText(2000),
  safetyInformationSource: optionalText(300),
  isActive: z.boolean().optional()
});

export const inventoryBatchSchema = z.object({
  medicineId: objectId,
  batchNumber: z.string().trim().min(1).max(80),
  expiryDate: z.coerce.date(),
  quantity: z.number().int().min(0).max(1000000),
  reorderLevel: z.number().int().min(0).max(1000000),
  unitPrice: z.number().min(0).max(100000000)
});

export const pharmacyBatchSchema = z.object({
  medicineId: objectId,
  batchNumber: z.string().trim().min(1).max(80),
  expiryDate: z.coerce.date(),
  quantity: z.number().int().min(0).max(1000000),
  reorderLevel: z.number().int().min(0).max(1000000),
  unitPrice: z.number().min(0).max(100000000)
});

export const invoiceSchema = z.object({
  patientId: objectId,
  items: z.array(z.object({
    chargeMasterId: objectId.optional(),
    description: z.string().trim().min(1).max(200).optional(),
    quantity: z.number().int().min(1).max(100000),
    unitPrice: z.number().min(0).max(100000000).optional()
  }).superRefine((item, context) => {
    if (!item.chargeMasterId && (!item.description || item.unitPrice === undefined)) {
      context.addIssue({
        code: 'custom',
        message: 'Manual invoice items require a description and unit price'
      });
    }
  })).min(1).max(100),
  tax: z.number().min(0).max(100000000).default(0),
  dueDate: optionalDate,
  notes: optionalText(1000)
});

export const paymentSchema = z.object({
  amount: z.number().positive().max(100000000),
  method: z.enum(['cash', 'card', 'bank_transfer', 'insurance', 'other']),
  transactionReference: optionalText(120)
});

export const refundSchema = z.object({
  amount: z.number().positive().max(100000000),
  reason: z.string().trim().min(1).max(1000)
});

export const bedSchema = z.object({
  ward: z.string().trim().min(1).max(80),
  room: optionalText(30),
  bedNumber: z.string().trim().min(1).max(30),
  unitType: z.enum(BED_UNIT_TYPES).default('general'),
  roomType: z.enum(BED_ROOM_TYPES).default('shared'),
  dailyRate: z.number().min(0).max(100000000).default(0),
  amenities: z.array(z.string().trim().min(1).max(80)).max(20).default([])
});

export const bedTransferSchema = z.object({
  bedId: objectId,
  reason: z.string().trim().min(2).max(500)
});

export const chargeMasterSchema = z.object({
  code: z.string().trim().min(1).max(30).transform((value) => value.toUpperCase()),
  name: z.string().trim().min(2).max(120),
  category: z.enum(IPD_CHARGE_CATEGORIES),
  unit: z.string().trim().min(1).max(40),
  unitPrice: z.number().min(0).max(100000000),
  isActive: z.boolean().optional()
});

export const admissionSchema = z.object({
  patientId: objectId,
  attendingDoctorId: objectId,
  bedId: objectId.optional(),
  ward: z.string().trim().min(1).max(80).optional(),
  room: optionalText(30),
  bedNumber: z.string().trim().min(1).max(30).optional(),
  reason: z.string().trim().min(2).max(1000),
  admittedAt: z.coerce.date().optional()
}).refine((value) => value.bedId || (value.ward && value.bedNumber), 'Select a bed or provide a ward and bed number');

export const dischargeSchema = z.object({
  dischargeSummary: optionalText(3000)
});

export const nursingObservationSchema = z.object({
  observedAt: z.coerce.date().optional(),
  vitals: z.object({
    bloodPressure: optionalText(40),
    pulse: optionalText(40),
    temperature: optionalText(40),
    respiratoryRate: optionalText(40),
    oxygenSaturation: optionalText(40),
    weight: optionalText(40)
  }),
  note: optionalText(2000)
});
