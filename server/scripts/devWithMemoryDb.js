const { MongoMemoryServer } = require('mongodb-memory-server');

async function startLocalDev() {
  if (!process.env.USE_REAL_MONGO) {
    const mongoServer = await MongoMemoryServer.create();
    const memoryUri = `${mongoServer.getUri()}typerace`;
    process.env.MONGODB_URI = memoryUri;
    process.env.MONGO_URI = memoryUri;
    console.log(`[TypeRace Dev] Started local in-memory MongoDB at ${memoryUri}`);

    const cleanup = async () => {
      await mongoServer.stop();
      process.exit(0);
    };
    process.on('SIGINT', cleanup);
    process.on('SIGTERM', cleanup);
  }

  const { startServer } = require('../src/server');
  const { seedAdmin } = require('./seedAdmin');

  await startServer();

  // Provision a local development admin account if configured or in dev mode
  const adminEmail = process.env.ADMIN_SEED_EMAIL || 'admin@typerace.local';
  const adminPassword = process.env.ADMIN_SEED_PASSWORD || 'AdminPass123';
  const adminUsername = process.env.ADMIN_SEED_USERNAME || 'typerace_admin';

  try {
    const res = await seedAdmin({
      username: adminUsername,
      email: adminEmail,
      password: adminPassword,
    });
    if (res.created) {
      console.log(`[TypeRace Dev] Seeded local admin (${adminEmail})`);
    }
  } catch (err) {
    console.warn('[TypeRace Dev] Admin seed skipped:', err.message);
  }
}

startLocalDev().catch((err) => {
  console.error('[TypeRace Dev] Failed to start:', err);
  process.exit(1);
});
