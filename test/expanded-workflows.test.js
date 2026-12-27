import test from 'node:test';
import assert from 'node:assert/strict';
import { TRIAGE_RANK, canTransitionExpandedWorkflow } from '../src/services/expanded-workflows.js';

test('emergency triage rank preserves clinical priority order', () => {
  assert.deepEqual(
    Object.values(TRIAGE_RANK),
    [1, 2, 3, 4, 5]
  );
  assert.ok(TRIAGE_RANK.resuscitation < TRIAGE_RANK.emergency);
  assert.ok(TRIAGE_RANK.emergency < TRIAGE_RANK.urgent);
  assert.ok(TRIAGE_RANK.urgent < TRIAGE_RANK.less_urgent);
  assert.ok(TRIAGE_RANK.less_urgent < TRIAGE_RANK.non_urgent);
});

test('imaging reports and orders follow their controlled lifecycle', () => {
  assert.equal(canTransitionExpandedWorkflow('imaging', 'ordered', 'scheduled'), true);
  assert.equal(canTransitionExpandedWorkflow('imaging', 'completed', 'verified'), true);
  assert.equal(canTransitionExpandedWorkflow('imaging', 'ordered', 'verified'), false);
  assert.equal(canTransitionExpandedWorkflow('imaging', 'verified', 'in_progress'), false);
});

test('emergency and surgery workflows reject invalid state jumps', () => {
  assert.equal(canTransitionExpandedWorkflow('emergency', 'waiting', 'triaged'), true);
  assert.equal(canTransitionExpandedWorkflow('emergency', 'waiting', 'discharged'), false);
  assert.equal(canTransitionExpandedWorkflow('surgery', 'requested', 'approved'), true);
  assert.equal(canTransitionExpandedWorkflow('surgery', 'requested', 'completed'), false);
});

test('insurance claims require submission/review before resolution', () => {
  assert.equal(canTransitionExpandedWorkflow('insuranceClaim', 'draft', 'submitted'), true);
  assert.equal(canTransitionExpandedWorkflow('insuranceClaim', 'submitted', 'under_review'), true);
  assert.equal(canTransitionExpandedWorkflow('insuranceClaim', 'draft', 'paid'), false);
  assert.equal(canTransitionExpandedWorkflow('insuranceClaim', 'paid', 'approved'), false);
});
