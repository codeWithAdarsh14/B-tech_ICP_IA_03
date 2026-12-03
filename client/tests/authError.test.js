import test from 'node:test';
import assert from 'node:assert/strict';
import { getAuthErrorMessage } from '../src/utils/authError.js';

test('shows safe, actionable messages for registration errors', () => {
  assert.match(
    getAuthErrorMessage({ status: 409, code: 'EMAIL_IN_USE' }, 'register'),
    /already exists/
  );
  assert.match(
    getAuthErrorMessage({ status: 409, code: 'USERNAME_TAKEN' }, 'register'),
    /username is already taken/
  );
  assert.equal(
    getAuthErrorMessage(
      { status: 400, code: 'VALIDATION_ERROR', message: 'Password must contain a number' },
      'register'
    ),
    'Password must contain a number'
  );
});

test('does not show internal server or network errors to the user', () => {
  const serverError = getAuthErrorMessage(
    { status: 500, message: 'MongoServerError: private database details' },
    'register'
  );
  assert.equal(serverError, 'Registration is temporarily unavailable. Please try again.');
  assert.doesNotMatch(serverError, /MongoServerError|private database details/);
  assert.equal(
    getAuthErrorMessage(new Error('Failed to fetch'), 'register'),
    'Registration is temporarily unavailable. Please try again.'
  );
});
