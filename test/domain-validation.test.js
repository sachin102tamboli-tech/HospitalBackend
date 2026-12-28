import test from 'node:test';
import assert from 'node:assert/strict';
import {
  labOrderSchema,
  labTestSchema,
  appointmentSchema,
  pharmacyBatchSchema,
  bedSchema,
  bedTransferSchema,
  patientSignupSchema,
  userStatusSchema
} from '../src/validation/schemas.js';
import { localDateTime, localTimeToUtc } from '../src/utils/domain.js';
import { generateScheduleSlots, parseAppointmentDate } from '../src/services/doctor-availability.js';
import { Patient } from '../src/models/patient.js';

const objectId = '507f1f77bcf86cd799439011';

test('lab order accepts a catalogue reference without duplicating the test name', () => {
  const result = labOrderSchema.safeParse({ patientId: objectId, labTestId: objectId });
  assert.equal(result.success, true);
});

test('lab order still requires either a catalogue reference or a manual test name', () => {
  const result = labOrderSchema.safeParse({ patientId: objectId });
  assert.equal(result.success, false);
});

test('lab catalogue validates configured fields and supplies a zero price default', () => {
  const result = labTestSchema.safeParse({ code: 'DEMO-1', name: 'Synthetic test' });
  assert.equal(result.success, true);
  if (result.success) assert.equal(result.data.price, 0);
});

test('user status accepts only boolean values', () => {
  assert.equal(userStatusSchema.safeParse({ isActive: false }).success, true);
  assert.equal(userStatusSchema.safeParse({ isActive: 'false' }).success, false);
});

test('pharmacy stock batches must reference an approved medicine', () => {
  const batch = {
    medicineId: objectId,
    batchNumber: 'DEMO-001',
    expiryDate: '2030-01-01',
    quantity: 10,
    reorderLevel: 2,
    unitPrice: 1.25
  };
  assert.equal(pharmacyBatchSchema.safeParse(batch).success, true);
  assert.equal(pharmacyBatchSchema.safeParse({ ...batch, medicineId: undefined, name: 'Uncatalogued medicine' }).success, false);
});

test('bed register supports hospital care units and room classes with safe defaults', () => {
  const bed = bedSchema.safeParse({
    ward: 'Critical Care',
    room: 'ICU-01',
    bedNumber: '01',
    unitType: 'icu',
    roomType: 'critical_care',
    dailyRate: 0,
    amenities: ['Oxygen', 'Monitor']
  });
  assert.equal(bed.success, true);
  assert.equal(bedSchema.safeParse({
    ward: 'Ward A',
    bedNumber: '01',
    unitType: 'unapproved_unit'
  }).success, false);
  const defaultBed = bedSchema.parse({ ward: 'Ward A', bedNumber: '01' });
  assert.equal(defaultBed.unitType, 'general');
  assert.equal(defaultBed.roomType, 'shared');
});

test('bed transfers require a valid destination and an auditable reason', () => {
  assert.equal(bedTransferSchema.safeParse({ bedId: objectId, reason: 'Escalation to ICU' }).success, true);
  assert.equal(bedTransferSchema.safeParse({ bedId: objectId, reason: ' ' }).success, false);
});

test('appointment times convert from local schedule time and reject nonexistent daylight-saving times', () => {
  const instant = localTimeToUtc('2026-01-15', '09:00', 'Asia/Kolkata');
  assert.equal(instant.toISOString(), '2026-01-15T03:30:00.000Z');
  assert.deepEqual(localDateTime(instant, 'Asia/Kolkata'), { date: '2026-01-15', time: '09:00' });
  assert.throws(
    () => localTimeToUtc('2026-03-08', '02:30', 'America/New_York'),
    (error) => error.status === 400,
  );
});

test('patient booking payload can omit patientId while still requiring the doctor and slot', () => {
  assert.equal(appointmentSchema.safeParse({
    doctorId: objectId,
    startsAt: '2030-01-15T09:00:00.000Z'
  }).success, true);
  assert.equal(appointmentSchema.safeParse({ startsAt: '2030-01-15T09:00:00.000Z' }).success, false);
});

test('schedule availability generates future slots and excludes unavailable days', () => {
  const schedule = {
    dayOfWeek: 1,
    startTime: '09:00',
    endTime: '10:30',
    timeZone: 'Asia/Kolkata',
    slotDurationMinutes: 30,
    capacity: 1,
    effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
    effectiveTo: null,
    unavailableDates: []
  };
  const slots = generateScheduleSlots(schedule, '2026-01-05', new Date('2026-01-05T04:00:00.000Z'));
  assert.deepEqual(slots.map((slot) => slot.time), ['10:00']);
  assert.deepEqual(
    generateScheduleSlots(
      { ...schedule, unavailableDates: [new Date('2026-01-05T00:00:00.000Z')] },
      '2026-01-05',
      new Date('2026-01-01T00:00:00.000Z')
    ),
    []
  );
});

test('appointment dates must be real calendar dates', () => {
  assert.throws(() => parseAppointmentDate('2026-02-30'), (error) => error.status === 400);
});

test('patient signup accepts an empty optional date of birth and rejects invalid dates', () => {
  const signup = {
    name: 'Portal Patient',
    email: 'patient@example.test',
    password: 'correct-horse-battery-staple',
    mobile: '+1 555 0100',
    dateOfBirth: '',
    agreeToTerms: true
  };
  const result = patientSignupSchema.safeParse(signup);
  assert.equal(result.success, true);
  if (result.success) assert.equal(result.data.dateOfBirth, undefined);
  assert.equal(patientSignupSchema.safeParse({ ...signup, dateOfBirth: 'not-a-date' }).success, false);
});

test('unlinked patient records omit the optional account reference', () => {
  const patient = new Patient({
    name: 'Unlinked Patient',
    createdBy: objectId,
    updatedBy: objectId
  });
  assert.equal(patient.userId, undefined);
});

test('schedule slot generation skips local times that do not exist during a daylight-saving change', () => {
  const schedule = {
    dayOfWeek: 0,
    startTime: '02:00',
    endTime: '03:00',
    timeZone: 'America/New_York',
    slotDurationMinutes: 30,
    capacity: 1,
    effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
    effectiveTo: null,
    unavailableDates: []
  };
  assert.deepEqual(
    generateScheduleSlots(schedule, '2026-03-08', new Date('2026-03-01T00:00:00.000Z')),
    []
  );
});
