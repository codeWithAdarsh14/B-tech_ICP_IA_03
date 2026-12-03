const bcrypt = require('bcryptjs');
const env = require('../src/config/env');
const { connectDB, disconnectDB } = require('../src/config/db');
const User = require('../src/models/User');
const { ROLES, ACCOUNT_STATUS, AUDIT_ACTIONS } = require('../src/constants/auth.constants');
const { createAuditLog } = require('../src/services/auth.service');
const {
  usernameSchema,
  emailSchema,
  passwordSchema,
  validatePayload,
} = require('../src/validations/auth.validation');
const { z } = require('zod');

const seedAdminSchema = z.object({
  username: usernameSchema,
  email: emailSchema,
  password: passwordSchema,
});

/**
 * Controlled provisioning for an ADMIN user.
 * Public registration can never create admins; admins must be provisioned via this script.
 */
async function seedAdmin({ username, email, password }) {
  const validated = validatePayload(seedAdminSchema, { username, email, password });

  const existing = await User.findOne({
    $or: [
      { email: validated.email },
      { usernameLower: validated.username.toLowerCase() },
    ],
  });

  if (existing) {
    if (existing.role === ROLES.ADMIN) {
      return { created: false, user: existing.toSafeJSON() };
    }
    throw new Error(
      `Account conflict: a non-admin user already uses email "${validated.email}" or username "${validated.username}".`
    );
  }

  const passwordHash = await bcrypt.hash(
    validated.password,
    env.security.bcryptSaltRounds
  );

  const adminUser = await User.create({
    username: validated.username,
    usernameLower: validated.username.toLowerCase(),
    email: validated.email,
    passwordHash,
    role: ROLES.ADMIN,
    status: ACCOUNT_STATUS.ACTIVE,
    isBanned: false,
  });

  await createAuditLog({
    actorId: adminUser._id,
    action: AUDIT_ACTIONS.ADMIN_SEEDED,
    targetType: 'USER',
    targetId: adminUser._id.toString(),
    details: { username: adminUser.username, email: adminUser.email },
  });

  return { created: true, user: adminUser.toSafeJSON() };
}

async function runSeedCli() {
  const username = process.env.ADMIN_SEED_USERNAME || 'typerace_admin';
  const email = process.env.ADMIN_SEED_EMAIL;
  const password = process.env.ADMIN_SEED_PASSWORD;

  if (!email || !password) {
    throw new Error(
      'ADMIN_SEED_EMAIL and ADMIN_SEED_PASSWORD environment variables are required to seed an admin.'
    );
  }

  await connectDB();
  try {
    const result = await seedAdmin({ username, email, password });
    if (result.created) {
      console.log(`[SeedAdmin] Created admin user: ${result.user.username} (${result.user.email})`);
    } else {
      console.log(`[SeedAdmin] Admin user already exists: ${result.user.username}`);
    }
  } finally {
    await disconnectDB();
  }
}

if (require.main === module) {
  runSeedCli().catch((err) => {
    console.error('[SeedAdmin] Error:', err.message);
    process.exit(1);
  });
}

module.exports = {
  seedAdmin,
};
