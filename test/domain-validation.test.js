import test from 'node:test';
import assert from 'node:assert/strict';
import {
  labOrderSchema,
  labTestSchema,
  pharmacyBatchSchema,
  userStatusSchema
} from '../src/validation/schemas.js';
import { localDateTime, localTimeToUtc } from '../src/utils/domain.js';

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

test('appointment times convert from local schedule time and reject nonexistent daylight-saving times', () => {
  const instant = localTimeToUtc('2026-01-15', '09:00', 'Asia/Kolkata');
  assert.equal(instant.toISOString(), '2026-01-15T03:30:00.000Z');
  assert.deepEqual(localDateTime(instant, 'Asia/Kolkata'), { date: '2026-01-15', time: '09:00' });
  assert.throws(
    () => localTimeToUtc('2026-03-08', '02:30', 'America/New_York'),
    (error) => error.status === 400,
  );
});
