const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const { createRequire } = require('node:module');
const request = require('supertest');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { connectDB, disconnectDB } = require('../src/config/db');
const env = require('../src/config/env');
const app = require('../src/app');
const { createRealtimeServer } = require('../src/server');

const clientRequire = createRequire(
  path.resolve(__dirname, '../../client/package.json')
);
const { io: ioClient } = clientRequire('socket.io-client');

let mongoServer;
let httpServer;
let ioServer;
let serverUrl;

before(async () => {
  mongoServer = await MongoMemoryServer.create();
  await connectDB(`${mongoServer.getUri()}typerace`);

  httpServer = http.createServer(app);
  ioServer = createRealtimeServer(httpServer);
  await new Promise((resolve) => {
    httpServer.listen(0, '127.0.0.1', () => {
      const addr = httpServer.address();
      serverUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

after(async () => {
  if (ioServer) {
    await new Promise((resolve) => ioServer.close(() => resolve()));
  }
  if (httpServer && httpServer.listening) {
    await new Promise((resolve) => httpServer.close(() => resolve()));
  }
  await disconnectDB();
  if (mongoServer) {
    await mongoServer.stop();
  }
});

const DEV_ORIGINS = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:5174',
  'http://127.0.0.1:5174',
];

test('Express CORS allows all local Vite dev origins with credentials', async () => {
  for (const origin of DEV_ORIGINS) {
    const res = await request(app)
      .get('/api/v1/health')
      .set('Origin', origin);

    assert.equal(res.status, 200);
    assert.equal(res.headers['access-control-allow-origin'], origin);
    assert.equal(res.headers['access-control-allow-credentials'], 'true');

    const preflight = await request(app)
      .options('/api/v1/auth/register')
      .set('Origin', origin)
      .set('Access-Control-Request-Method', 'POST');

    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers['access-control-allow-origin'], origin);
    assert.equal(preflight.headers['access-control-allow-credentials'], 'true');
  }
});

test('Express CORS rejects disallowed origins', async () => {
  const res = await request(app)
    .post('/api/v1/auth/register')
    .set('Origin', 'https://evil.example.com')
    .send({});

  assert.equal(res.status, 500);
  assert.match(res.body.message || res.text || '', /Origin not allowed by CORS/);
  assert.equal(res.headers['access-control-allow-origin'], undefined);
});

test('Production CORS restricts to configured origins and never allows wildcard', () => {
  const prodOrigins = env.resolveAllowedOrigins({
    nodeEnv: 'production',
    corsOrigins: 'https://typerace.example.com, *',
    clientUrl: '',
  });
  assert.deepEqual(prodOrigins, ['https://typerace.example.com']);
  assert.ok(!prodOrigins.includes('*'));
  assert.ok(!prodOrigins.includes('http://localhost:5174'));

  const validator = env.createCorsOriginValidator(prodOrigins);
  validator('https://typerace.example.com', (err, allowed) => {
    assert.equal(err, null);
    assert.equal(allowed, true);
  });
  validator('http://localhost:5174', (err) => {
    assert.match(err.message, /Origin not allowed by CORS/);
  });
});

test('Production CORS includes CLIENT_URL alongside any explicit CORS_ORIGINS', () => {
  const prodOrigins = env.resolveAllowedOrigins({
    nodeEnv: 'production',
    corsOrigins: 'https://admin.example.com',
    clientUrl: 'https://b-tech-icp-ia-03.vercel.app/',
  });

  assert.deepEqual(prodOrigins, [
    'https://admin.example.com',
    'https://b-tech-icp-ia-03.vercel.app',
  ]);

  const validator = env.createCorsOriginValidator(prodOrigins);
  validator('https://b-tech-icp-ia-03.vercel.app', (err, allowed) => {
    assert.equal(err, null);
    assert.equal(allowed, true);
  });
});

test('Express accepts a credentialed preflight from the production frontend origin', async () => {
  const originalValidator = env.corsOriginValidator;
  const productionOrigins = env.resolveAllowedOrigins({
    nodeEnv: 'production',
    clientUrl: 'https://b-tech-icp-ia-03.vercel.app',
    corsOrigins: '',
  });
  env.corsOriginValidator = env.createCorsOriginValidator(productionOrigins);

  try {
    const productionApp = app.createApp();
    const response = await request(productionApp)
      .options('/api/v1/auth/register')
      .set('Origin', 'https://b-tech-icp-ia-03.vercel.app')
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'content-type,authorization');

    assert.equal(response.status, 204);
    assert.equal(
      response.headers['access-control-allow-origin'],
      'https://b-tech-icp-ia-03.vercel.app'
    );
    assert.equal(response.headers['access-control-allow-credentials'], 'true');
  } finally {
    env.corsOriginValidator = originalValidator;
  }
});

test('Production CORS does not fall back to a localhost origin when unconfigured', () => {
  assert.deepEqual(
    env.resolveAllowedOrigins({ nodeEnv: 'production', corsOrigins: '', clientUrl: '' }),
    []
  );
});

test('Production cross-origin auth cookies default to SameSite=None and Secure', () => {
  const productionEnv = env.createEnv({
    NODE_ENV: 'production',
    JWT_ACCESS_SECRET: 'a'.repeat(40),
    JWT_REFRESH_SECRET: 'b'.repeat(40),
    CLIENT_URL: 'https://b-tech-icp-ia-03.vercel.app',
  });

  assert.equal(productionEnv.security.cookieSameSite, 'none');
  assert.equal(productionEnv.security.cookieSecure, true);
});

test('Socket.IO CORS allows localhost:5174 and rejects disallowed origins', async () => {
  const guestRes = await request(app)
    .post('/api/v1/auth/guest')
    .set('Origin', 'http://localhost:5174')
    .send({ username: 'CorsProbe' });
  assert.equal(guestRes.status, 201);
  assert.equal(guestRes.headers['access-control-allow-origin'], 'http://localhost:5174');
  const guestToken = guestRes.body.data.accessToken;

  const allowedSocket = ioClient(serverUrl, {
    transports: ['polling'],
    withCredentials: true,
    auth: { token: guestToken },
    extraHeaders: { Origin: 'http://localhost:5174' },
    reconnection: false,
  });

  await new Promise((resolve, reject) => {
    allowedSocket.once('connect', resolve);
    allowedSocket.once('connect_error', reject);
  });
  allowedSocket.disconnect();

  const rejectedSocket = ioClient(serverUrl, {
    transports: ['polling'],
    withCredentials: true,
    auth: { token: guestToken },
    extraHeaders: { Origin: 'https://evil.example.com' },
    reconnection: false,
  });

  await assert.rejects(
    new Promise((resolve, reject) => {
      rejectedSocket.once('connect', () => resolve());
      rejectedSocket.once('connect_error', (err) => reject(err));
    })
  );
  rejectedSocket.disconnect();
});

test('Default backend port resolves to 5001 when PORT is unset', () => {
  const prevPort = process.env.PORT;
  // An empty process value prevents dotenv from reintroducing a local .env PORT.
  process.env.PORT = '';
  delete require.cache[require.resolve('../src/config/env')];
  const freshEnv = require('../src/config/env');
  assert.equal(freshEnv.port, 5001);
  if (prevPort !== undefined) {
    process.env.PORT = prevPort;
  }
  delete require.cache[require.resolve('../src/config/env')];
});
