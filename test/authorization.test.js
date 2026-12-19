import test from 'node:test';
import assert from 'node:assert/strict';
import { authorize } from '../src/middleware/authorize.js';

test('authorization permits an explicitly allowed role', () => {
  let error;
  authorize('admin', 'receptionist')(
    { user: { roles: ['receptionist'] } },
    {},
    (nextError) => { error = nextError; }
  );
  assert.equal(error, undefined);
});

test('authorization rejects users without an allowed role', () => {
  let error;
  authorize('admin')(
    { user: { roles: ['doctor'] } },
    {},
    (nextError) => { error = nextError; }
  );
  assert.equal(error.status, 403);
});
