const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { connectDB, disconnectDB, getDBHealth, classifyMongoError } = require('../src/config/db');
const app = require('../src/app');
const User = require('../src/models/User');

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

  const username = `db_probe_${crypto.randomBytes(4).toString('hex')}`;
  const saved = await User.create({
    username,
    usernameLower: username.toLowerCase(),
    email: `${username}@example.test`,
    passwordHash: await bcrypt.hash('TestPassword123', 4),
  });
  const id = saved._id;

  // A new Mongoose connection sees the document saved through the previous one.
  await disconnectDB();
  await connectDB(uri);
  const persisted = await User.findById(id).select('+passwordHash');
  assert.ok(persisted);
  assert.equal(persisted.username, username);
  assert.ok(persisted.passwordHash.startsWith('$2'));

  persisted.username = `${username}_upd`;
  await persisted.save();
  assert.equal((await User.findById(id)).username, `${username}_upd`);

  await User.deleteOne({ _id: id });
  assert.equal(await User.findById(id), null);
});

test('reports disconnected state after clean shutdown', async () => {
  await disconnectDB();
  assert.equal(getDBHealth().connected, false);
  assert.equal(getDBHealth().readyState, 0);

  const res = await request(app).get('/api/v1/health');
  assert.equal(res.status, 503);
  assert.equal(res.body.ok, false);
  assert.equal(res.body.status, 'degraded');
  assert.equal(res.body.database.connected, false);
});

test('rejects URI containing template placeholders', async () => {
  await assert.rejects(
    connectDB('mongodb+srv://<username>:<password>@<cluster-host>/typerace'),
    /template placeholders/
  );
  assert.equal(mongoose.connection.readyState, 0);
});

test('classifies DNS, auth, timeout, and network errors without leaking credentials', () => {
  const dnsErr = classifyMongoError(
    Object.assign(new Error('querySrv ECONNREFUSED _mongodb._tcp.cluster.example.net'), {
      code: 'ECONNREFUSED',
    })
  );
  assert.equal(dnsErr.category, 'DNS_ERROR');
  assert.equal(dnsErr.retryable, false);

  const authErr = classifyMongoError(
    Object.assign(new Error('bad auth : authentication failed for mongodb+srv://u:secret@h/typerace'), {
      name: 'MongoServerError',
      code: 18,
      codeName: 'AuthenticationFailed',
    })
  );
  assert.equal(authErr.category, 'AUTH_ERROR');
  assert.equal(authErr.retryable, false);
  assert.doesNotMatch(authErr.message, /secret/);

  const timeoutErr = classifyMongoError(
    Object.assign(new Error('Server selection timed out after 10000 ms'), {
      name: 'MongoServerSelectionError',
    })
  );
  assert.equal(timeoutErr.category, 'TIMEOUT_ERROR');
  assert.equal(timeoutErr.retryable, true);

  const networkErr = classifyMongoError(
    Object.assign(new Error('connect ECONNRESET'), {
      name: 'MongoNetworkError',
      code: 'ECONNRESET',
    })
  );
  assert.equal(networkErr.category, 'NETWORK_ERROR');
  assert.equal(networkErr.retryable, true);
});
