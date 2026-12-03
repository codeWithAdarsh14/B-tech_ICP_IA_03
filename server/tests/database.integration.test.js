const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { connectDB, disconnectDB, getDBHealth } = require('../src/config/db');

let mongoServer;

after(async () => {
  await disconnectDB();
  if (mongoServer) await mongoServer.stop();
});

test('requires a configured MongoDB URI', async () => {
  await assert.rejects(
    connectDB(''),
    /MONGODB_URI \(or legacy MONGO_URI\) is not configured/
  );
  assert.equal(mongoose.connection.readyState, 0);
});

test('refuses a URI that would write to another database without exposing its credentials', async () => {
  const privateMarker = 'never-print-this-password';
  const uri = `mongodb+srv://db_user:${privateMarker}@cluster.example.net/pagination_lab`;

  await assert.rejects(connectDB(uri), (error) => {
    assert.match(error.message, /must target the typerace database/);
    assert.doesNotMatch(error.message, new RegExp(privateMarker));
    assert.doesNotMatch(error.message, /mongodb\+srv/);
    return true;
  });
  assert.equal(mongoose.connection.readyState, 0);
});

test('sanitizes connection errors without exposing URI credentials', async () => {
  const privateMarker = 'never-print-this-password';
  const uri = `mongodb://db_user:${privateMarker}@127.0.0.1:1/typerace`;

  await assert.rejects(
    connectDB(uri, { serverSelectionTimeoutMS: 100 }),
    (error) => {
      assert.match(error.message, /MongoDB connection failed/);
      assert.doesNotMatch(error.message, new RegExp(privateMarker));
      assert.doesNotMatch(error.message, /mongodb:\/\//);
      return true;
    }
  );
  assert.equal(mongoose.connection.readyState, 0);
});

test('reuses one Mongoose connection and reports health', async () => {
  mongoServer = await MongoMemoryServer.create();
  const uri = `${mongoServer.getUri()}typerace`;
  const [first, second] = await Promise.all([connectDB(uri), connectDB(uri)]);

  assert.strictEqual(first, mongoose);
  assert.strictEqual(second, mongoose);
  assert.deepEqual(getDBHealth(), {
    connected: true,
    readyState: 1,
    database: 'typerace',
  });
});

test('reports disconnected state after clean shutdown', async () => {
  await disconnectDB();
  assert.equal(getDBHealth().connected, false);
  assert.equal(getDBHealth().readyState, 0);
});
