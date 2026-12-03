'use strict';

/**
 * Idempotent database seeding script for TypeRace development & testing.
 *
 * Usage:
 *   node server/scripts/seed.js
 *
 * Safety guarantees:
 *  - Never deletes existing database records.
 *  - Never inserts production credentials.
 *  - Safe to rerun repeatedly (checks/upserts by deterministic keys).
 */

const crypto = require('crypto');
const path = require('path');
const { resolveModels, tryRequire } = require('../src/utils/member4.helpers');

function createDevPasswordHash() {
  const devInput = process.env.SEED_DEV_PASSWORD || 'dev-seed-only-local-password';
  return crypto.scryptSync(devInput, 'typerace-dev-seed-salt', 32).toString('hex');
}

function daysAgoUtc(daysAgo, hour = 12, minute = 0) {
  const now = new Date();
  return new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate() - daysAgo,
      hour,
      minute,
      0,
      0
    )
  );
}

function buildSeedFixtures() {
  const devPasswordHash = createDevPasswordHash();

  const users = [
    {
      _id: 'seed_user_alice',
      seedKey: 'seed_user_alice',
      username: 'alice_types',
      displayName: 'Alice Keys',
      email: 'alice.seed@example.invalid',
      passwordHash: devPasswordHash,
      role: 'user',
      isAdmin: false,
      isProfilePublic: true,
      privacy: { showOnLeaderboard: true, showStats: true },
      isBanned: false,
      isDeleted: false,
      createdAt: daysAgoUtc(30, 9),
    },
    {
      _id: 'seed_user_bob',
      seedKey: 'seed_user_bob',
      username: 'bob_racer',
      displayName: 'Bob Racer',
      email: 'bob.seed@example.invalid',
      passwordHash: devPasswordHash,
      role: 'user',
      isAdmin: false,
      isProfilePublic: true,
      privacy: { showOnLeaderboard: true, showStats: true },
      isBanned: false,
      isDeleted: false,
      createdAt: daysAgoUtc(25, 10),
    },
    {
      _id: 'seed_user_charlie',
      seedKey: 'seed_user_charlie',
      username: 'charlie_swift',
      displayName: 'Charlie Swift',
      email: 'charlie.seed@example.invalid',
      passwordHash: devPasswordHash,
      role: 'user',
      isAdmin: false,
      isProfilePublic: true,
      privacy: { showOnLeaderboard: true, showStats: true },
      isBanned: false,
      isDeleted: false,
      createdAt: daysAgoUtc(20, 11),
    },
    {
      _id: 'seed_user_diana_private',
      seedKey: 'seed_user_diana_private',
      username: 'diana_private',
      displayName: 'Diana Private',
      email: 'diana.seed@example.invalid',
      passwordHash: devPasswordHash,
      role: 'user',
      isAdmin: false,
      isProfilePublic: false,
      privacy: { showOnLeaderboard: false, showStats: false },
      isBanned: false,
      isDeleted: false,
      createdAt: daysAgoUtc(15, 14),
    },
    {
      _id: 'seed_admin_mod',
      seedKey: 'seed_admin_mod',
      username: 'admin_mod',
      displayName: 'Seed Moderator',
      email: 'admin.seed@example.invalid',
      passwordHash: devPasswordHash,
      role: 'admin',
      isAdmin: true,
      isProfilePublic: true,
      privacy: { showOnLeaderboard: false, showStats: false },
      isBanned: false,
      isDeleted: false,
      createdAt: daysAgoUtc(40, 8),
    },
  ];

  const prompts = [
    {
      _id: 'seed_prompt_1',
      seedKey: 'seed_prompt_1',
      difficulty: 'medium',
      category: 'programming',
      text: 'Clean code always looks like it was written by someone who cares about simplicity and clarity.',
    },
    {
      _id: 'seed_prompt_2',
      seedKey: 'seed_prompt_2',
      difficulty: 'easy',
      category: 'general',
      text: 'The quick brown fox jumps over the lazy dog while practicing steady rhythm and high accuracy.',
    },
    {
      _id: 'seed_prompt_3',
      seedKey: 'seed_prompt_3',
      difficulty: 'hard',
      category: 'systems',
      text: 'Deterministic server-side scoring ensures every millisecond and keystroke delta remains fair across peers.',
    },
  ];

  const raceResults = [
    {
      _id: 'seed_result_1',
      seedKey: 'seed_result_1',
      raceId: 'seed_race_today_1',
      userId: 'seed_user_alice',
      wpm: 112,
      rawWpm: 118,
      accuracy: 98.4,
      wordsTyped: 56,
      charactersTyped: 280,
      durationMs: 30000,
      status: 'completed',
      completed: true,
      isFlagged: false,
      disqualified: false,
      completedAt: daysAgoUtc(0, 10, 15),
      createdAt: daysAgoUtc(0, 10, 15),
    },
    {
      _id: 'seed_result_2',
      seedKey: 'seed_result_2',
      raceId: 'seed_race_today_1',
      userId: 'seed_user_bob',
      wpm: 98,
      rawWpm: 103,
      accuracy: 96.8,
      wordsTyped: 49,
      charactersTyped: 245,
      durationMs: 30000,
      status: 'completed',
      completed: true,
      isFlagged: false,
      disqualified: false,
      completedAt: daysAgoUtc(0, 10, 16),
      createdAt: daysAgoUtc(0, 10, 16),
    },
    {
      _id: 'seed_result_3',
      seedKey: 'seed_result_3',
      raceId: 'seed_race_yesterday_1',
      userId: 'seed_user_bob',
      wpm: 121,
      rawWpm: 126,
      accuracy: 99.1,
      wordsTyped: 60,
      charactersTyped: 302,
      durationMs: 30000,
      status: 'completed',
      completed: true,
      isFlagged: false,
      disqualified: false,
      completedAt: daysAgoUtc(1, 15, 20),
      createdAt: daysAgoUtc(1, 15, 20),
    },
    {
      _id: 'seed_result_4',
      seedKey: 'seed_result_4',
      raceId: 'seed_race_week_1',
      userId: 'seed_user_alice',
      wpm: 105,
      rawWpm: 110,
      accuracy: 97.2,
      wordsTyped: 52,
      charactersTyped: 262,
      durationMs: 30000,
      status: 'completed',
      completed: true,
      isFlagged: false,
      disqualified: false,
      completedAt: daysAgoUtc(3, 18, 0),
      createdAt: daysAgoUtc(3, 18, 0),
    },
    {
      _id: 'seed_result_5',
      seedKey: 'seed_result_5',
      raceId: 'seed_race_week_2',
      userId: 'seed_user_charlie',
      wpm: 88,
      rawWpm: 94,
      accuracy: 94.5,
      wordsTyped: 44,
      charactersTyped: 220,
      durationMs: 30000,
      status: 'completed',
      completed: true,
      isFlagged: false,
      disqualified: false,
      completedAt: daysAgoUtc(7, 13, 30),
      createdAt: daysAgoUtc(7, 13, 30),
    },
    {
      _id: 'seed_result_6',
      seedKey: 'seed_result_6',
      raceId: 'seed_race_private_1',
      userId: 'seed_user_diana_private',
      wpm: 130,
      rawWpm: 134,
      accuracy: 99.5,
      wordsTyped: 65,
      charactersTyped: 325,
      durationMs: 30000,
      status: 'completed',
      completed: true,
      isFlagged: false,
      disqualified: false,
      completedAt: daysAgoUtc(0, 9, 45),
      createdAt: daysAgoUtc(0, 9, 45),
    },
    {
      _id: 'seed_result_7_flagged',
      seedKey: 'seed_result_7_flagged',
      raceId: 'seed_race_anomaly_1',
      userId: 'seed_user_charlie',
      wpm: 245,
      rawWpm: 260,
      accuracy: 100,
      wordsTyped: 122,
      charactersTyped: 612,
      durationMs: 30000,
      status: 'completed',
      completed: true,
      isFlagged: true,
      disqualified: true,
      completedAt: daysAgoUtc(2, 11, 10),
      createdAt: daysAgoUtc(2, 11, 10),
    },
  ];

  const flags = [
    {
      _id: 'seed_flag_pending_1',
      seedKey: 'seed_flag_pending_1',
      userId: 'seed_user_charlie',
      raceId: 'seed_race_anomaly_1',
      raceResultId: 'seed_result_7_flagged',
      reason: 'speed_ceiling_exceeded',
      severity: 'high',
      status: 'pending',
      details: 'Recorded WPM (245) exceeded SPEED_CEILING_WPM (220).',
      metrics: { observedWpm: 245, speedCeilingWpm: 220, keystrokeVarianceMs: 4.2 },
      reviewedBy: null,
      reviewedAt: null,
      resolutionNote: null,
      createdAt: daysAgoUtc(2, 11, 11),
      updatedAt: daysAgoUtc(2, 11, 11),
    },
    {
      _id: 'seed_flag_resolved_1',
      seedKey: 'seed_flag_resolved_1',
      userId: 'seed_user_bob',
      raceId: 'seed_race_yesterday_1',
      raceResultId: 'seed_result_3',
      reason: 'keystroke_burst_check',
      severity: 'low',
      status: 'resolved',
      details: 'Short burst speed spike detected during final word.',
      metrics: { peakBurstWpm: 165, averageWpm: 121 },
      reviewedBy: 'seed_admin_mod',
      reviewedAt: daysAgoUtc(1, 16, 0),
      resolutionNote: 'Verified valid burst on familiar phrase.',
      createdAt: daysAgoUtc(1, 15, 21),
      updatedAt: daysAgoUtc(1, 16, 0),
    },
    {
      _id: 'seed_flag_dismissed_1',
      seedKey: 'seed_flag_dismissed_1',
      userId: 'seed_user_alice',
      raceId: 'seed_race_week_1',
      raceResultId: 'seed_result_4',
      reason: 'focus_change_warning',
      severity: 'low',
      status: 'dismissed',
      details: 'Browser window lost focus briefly before countdown.',
      metrics: { focusLostBeforeStartMs: 420 },
      reviewedBy: 'seed_admin_mod',
      reviewedAt: daysAgoUtc(3, 19, 0),
      resolutionNote: 'Occurred prior to race start; no anomaly.',
      createdAt: daysAgoUtc(3, 18, 1),
      updatedAt: daysAgoUtc(3, 19, 0),
    },
  ];

  return { users, prompts, raceResults, flags };
}

async function upsertCollectionRecords(Model, records, uniqueKeyFn) {
  if (!Model) {
    return { inserted: 0, skipped: records.length, unavailable: true };
  }

  let inserted = 0;
  let skipped = 0;

  for (const doc of records) {
    const filter = uniqueKeyFn(doc);
    const existing = await Model.findOne(filter);
    if (existing) {
      skipped += 1;
      continue;
    }

    if (typeof Model.create === 'function') {
      await Model.create(doc);
      inserted += 1;
    } else if (typeof Model.updateOne === 'function') {
      await Model.updateOne(filter, { $setOnInsert: doc }, { upsert: true });
      inserted += 1;
    }
  }

  return { inserted, skipped, unavailable: false };
}

async function seedDatabase(options = {}) {
  const logger = options.logger || console;
  const models = resolveModels(options.models || {});
  const fixtures = buildSeedFixtures();

  const summary = {
    users: await upsertCollectionRecords(models.User, fixtures.users, (u) => ({
      $or: [{ seedKey: u.seedKey }, { username: u.username }],
    })),
    prompts: await upsertCollectionRecords(models.Prompt, fixtures.prompts, (p) => ({
      seedKey: p.seedKey,
    })),
    raceResults: await upsertCollectionRecords(models.RaceResult, fixtures.raceResults, (r) => ({
      seedKey: r.seedKey,
    })),
    flags: await upsertCollectionRecords(models.Flag, fixtures.flags, (f) => ({
      seedKey: f.seedKey,
    })),
  };

  if (logger && typeof logger.info === 'function') {
    logger.info('[seed] Completed idempotent seed:', summary);
  }

  return summary;
}

async function runCli() {
  const dotenv = tryRequire('dotenv');
  if (dotenv) {
    dotenv.config({ path: path.resolve(__dirname, '../.env') });
  }

  const existingDbConnector =
    tryRequire('../src/config/db') ||
    tryRequire('../src/config/database');
  const mongoose = tryRequire('mongoose');

  if (!existingDbConnector && !mongoose) {
    console.error('[seed] Neither mongoose nor src/config/db is installed/configured yet.');
    process.exitCode = 1;
    return;
  }

  let connectedHere = false;
  try {
    if (existingDbConnector && typeof existingDbConnector.connectDB === 'function') {
      await existingDbConnector.connectDB();
    } else if (typeof existingDbConnector === 'function') {
      await existingDbConnector();
    } else if (mongoose) {
      const mongoUri = process.env.MONGO_URI;
      if (!mongoUri) {
        throw new Error('MONGO_URI environment variable is required to run seed script.');
      }
      await mongoose.connect(mongoUri);
      connectedHere = true;
    }

    await seedDatabase();
  } finally {
    if (connectedHere && mongoose && mongoose.connection) {
      await mongoose.connection.close();
    }
  }
}

if (require.main === module) {
  runCli().catch((err) => {
    console.error('[seed] Failed:', err.message);
    process.exitCode = 1;
  });
}

module.exports = {
  buildSeedFixtures,
  seedDatabase,
};
