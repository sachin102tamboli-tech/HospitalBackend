import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canTransitionAppointmentStatus,
  isAppointmentReservationActive
} from '../src/services/appointment-workflow.js';

test('appointment status transitions follow the configured workflow', () => {
  assert.equal(canTransitionAppointmentStatus('booked', 'confirmed'), true);
  assert.equal(canTransitionAppointmentStatus('checked_in', 'completed'), false);
  assert.equal(canTransitionAppointmentStatus('completed', 'booked'), false);
});

test('only open appointment states reserve a doctor time slot', () => {
  assert.equal(isAppointmentReservationActive('confirmed'), true);
  assert.equal(isAppointmentReservationActive('cancelled'), false);
  assert.equal(isAppointmentReservationActive('completed'), false);
});
