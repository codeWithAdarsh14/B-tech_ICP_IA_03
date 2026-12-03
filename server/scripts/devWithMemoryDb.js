const { MongoMemoryServer } = require('mongodb-memory-server');

async function startLocalDev() {
  if (!process.env.MONGO_URI) {
    const mongoServer = await MongoMemoryServer.create();
    process.env.MONGO_URI = mongoServer.getUri();
    console.log(`[TypeRace Dev] Started local in-memory MongoDB at ${process.env.MONGO_URI}`);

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
