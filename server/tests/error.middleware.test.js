const test = require('node:test');
const assert = require('node:assert/strict');
const { errorHandler } = require('../src/middlewares/error.middleware');

function createResponse() {
  return {
    statusCode: null,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

test('returns a safe 503 code for MongoDB connection failures', () => {
  const response = createResponse();
  const error = Object.assign(
    new Error('Connection failed for mongodb+srv://user:private-value@host'),
    { name: 'MongooseServerSelectionError' }
  );

  errorHandler(error, {}, response, () => {});

  assert.equal(response.statusCode, 503);
  assert.equal(response.body.error.code, 'DATABASE_UNAVAILABLE');
  assert.doesNotMatch(JSON.stringify(response.body), /private-value|mongodb\+srv/);
});
