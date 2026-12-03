'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createInMemoryDatabase, createHttpTestApp } = require('./helpers/testHarness');
const { createLeaderboardRouter } = require('../src/routes/leaderboard.routes');
const { createProfileStatsRouter } = require('../src/routes/profileStats.routes');
const { createAdminRouter } = require('../src/routes/admin.routes');
const { seedDatabase } = require('../scripts/seed');

function utcDateKey(daysAgo = 0) {
  const now = new Date();
  const d = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - daysAgo)
  );
  return d.toISOString().slice(0, 10);
}

function utcTimestamp(daysAgo = 0, hour = 12, minute = 0) {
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

async function setupServerWithDb(db) {
  const tokenUserMap = new Map([
    ['token-alice', { _id: 'seed_user_alice', username: 'alice_types', role: 'user', isAdmin: false }],
    ['token-bob', { _id: 'seed_user_bob', username: 'bob_racer', role: 'user', isAdmin: false }],
    ['token-diana', { _id: 'seed_user_diana_private', username: 'diana_private', role: 'user', isAdmin: false }],
    ['token-admin', { _id: 'seed_admin_mod', username: 'admin_mod', role: 'admin', isAdmin: true }],
    ['token-banned-admin', { _id: 'banned_admin', username: 'bad_admin', role: 'admin', isAdmin: true, isBanned: true }],
  ]);

  const optionalAuthMiddleware = (req, _res, next) => {
    const auth = req.headers && req.headers.authorization;
    if (auth && auth.startsWith('Bearer ')) {
      const token = auth.slice('Bearer '.length).trim();
      req.user = tokenUserMap.get(token) || null;
    }
    next();
  };

  const authMiddleware = (req, res, next) => {
    optionalAuthMiddleware(req, res, () => {
      if (!req.user) {
        return res.status(401).json({
          success: false,
          error: { code: 'UNAUTHORIZED', message: 'Authentication required' },
        });
      }
      return next();
    });
  };

  return createHttpTestApp((app, express) => {
    app.use(
      '/api/leaderboards',
      createLeaderboardRouter({
        express,
        User: db.User,
        RaceResult: db.RaceResult,
        optionalAuthMiddleware,
      })
    );
    app.use(
      '/api/stats',
      createProfileStatsRouter({
        express,
        User: db.User,
        RaceResult: db.RaceResult,
        optionalAuthMiddleware,
        authMiddleware,
      })
    );
    app.use(
      '/api/admin',
      createAdminRouter({
        express,
        User: db.User,
        RaceResult: db.RaceResult,
        Flag: db.Flag,
        authMiddleware,
      })
    );
  });
}

async function httpJson(server, pathUrl, options = {}) {
  return server.request(options.method || 'GET', pathUrl, options);
}

test('Empty database conditions return clean empty responses across all endpoints', async () => {
  const db = createInMemoryDatabase();
  // Create only an admin user in memory for admin auth lookup
  await db.User.create({
    _id: 'seed_admin_mod',
    username: 'admin_mod',
    role: 'admin',
    isAdmin: true,
  });

  const server = await setupServerWithDb(db);
  try {
    const daily = await httpJson(server, '/api/leaderboards/daily');
    assert.equal(daily.status, 200);
    assert.equal(daily.body.success, true);
    assert.deepEqual(daily.body.data.entries, []);
    assert.equal(daily.body.data.pagination.total, 0);
    assert.equal(daily.body.data.pagination.totalPages, 0);

    const allTime = await httpJson(server, '/api/leaderboards/all-time');
    assert.equal(allTime.status, 200);
    assert.deepEqual(allTime.body.data.entries, []);

    const dash = await httpJson(server, '/api/admin/dashboard', {
      headers: { Authorization: 'Bearer token-admin' },
    });
    assert.equal(dash.status, 200);
    assert.equal(dash.body.data.overview.users.totalUsers, 1);
    assert.equal(dash.body.data.overview.races.totalRaces, 0);
    assert.equal(dash.body.data.overview.flags.total, 0);
    assert.deepEqual(dash.body.data.recentActivity.recentRaces, []);
    assert.deepEqual(dash.body.data.recentActivity.recentFlags, []);

    const flags = await httpJson(server, '/api/admin/flags', {
      headers: { Authorization: 'Bearer token-admin' },
    });
    assert.equal(flags.status, 200);
    assert.deepEqual(flags.body.data.flags, []);
    assert.equal(flags.body.data.pagination.total, 0);
  } finally {
    await server.close();
  }
});

test('Daily and all-time leaderboards enforce ranking rules, tie-breakers, privacy, anti-cheat ceiling, and pagination', async () => {
  const db = createInMemoryDatabase();
  await seedDatabase({ models: db, logger: { info: () => {} } });

  // Add a tie-breaker user who matched Alice's daily WPM (112) with higher accuracy (99.2 > 98.4)
  await db.User.create({
    _id: 'tie_user',
    username: 'tie_winner',
    displayName: 'Tie Winner',
    email: 'tie@example.invalid',
    isProfilePublic: true,
    privacy: { showOnLeaderboard: true, showStats: true },
  });
  await db.RaceResult.create({
    _id: 'tie_race_today',
    raceId: 'race_tie_1',
    userId: 'tie_user',
    wpm: 112,
    rawWpm: 115,
    accuracy: 99.2,
    wordsTyped: 56,
    durationMs: 30000,
    status: 'completed',
    completed: true,
    isFlagged: false,
    disqualified: false,
    completedAt: utcTimestamp(0, 14, 0),
    createdAt: utcTimestamp(0, 14, 0),
  });

  // Add a banned user with unrealistically fast score (should be excluded)
  await db.User.create({
    _id: 'banned_racer',
    username: 'banned_guy',
    isBanned: true,
    isProfilePublic: true,
  });
  await db.RaceResult.create({
    _id: 'banned_race',
    userId: 'banned_racer',
    wpm: 199,
    accuracy: 100,
    status: 'completed',
    completedAt: utcTimestamp(0, 11, 0),
  });

  const server = await setupServerWithDb(db);
  try {
    // 1. Daily leaderboard: tie_winner (112, 99.2%) > alice_types (112, 98.4%) > bob_racer (98)
    // diana_private (130) & banned_guy (199) must NOT appear!
    const daily = await httpJson(
      server,
      `/api/leaderboards/daily?date=${utcDateKey(0)}`,
      { headers: { Authorization: 'Bearer token-bob' } }
    );
    assert.equal(daily.status, 200);
    const dailyUsernames = daily.body.data.entries.map((e) => e.user.username);
    assert.deepEqual(dailyUsernames, ['tie_winner', 'alice_types', 'bob_racer']);
    assert.equal(daily.body.data.entries[0].rank, 1);
    assert.equal(daily.body.data.entries[1].rank, 2);
    assert.equal(daily.body.data.entries[2].rank, 3);
    assert.equal(daily.body.data.currentUser.rank, 3);
    // Ensure sensitive fields are never leaked
    assert.equal(daily.body.data.entries[0].user.email, undefined);
    assert.equal(daily.body.data.entries[0].user.passwordHash, undefined);

    // 2. All-time leaderboard: bob_racer (121 yesterday) > tie_winner (112, 99.2%) > alice_types (112, 98.4%) > charlie_swift (88, flagged 245 excluded)
    const allTimePage1 = await httpJson(
      server,
      '/api/leaderboards/all-time?page=1&limit=2'
    );
    assert.equal(allTimePage1.status, 200);
    assert.deepEqual(
      allTimePage1.body.data.entries.map((e) => [e.rank, e.user.username, e.bestWpm]),
      [
        [1, 'bob_racer', 121],
        [2, 'tie_winner', 112],
      ]
    );
    assert.equal(allTimePage1.body.data.pagination.total, 4);
    assert.equal(allTimePage1.body.data.pagination.totalPages, 2);
    assert.equal(allTimePage1.body.data.pagination.hasNextPage, true);

    const allTimePage2 = await httpJson(
      server,
      '/api/leaderboards/all-time?page=2&limit=2',
      { headers: { Authorization: 'Bearer token-alice' } }
    );
    assert.equal(allTimePage2.status, 200);
    assert.deepEqual(
      allTimePage2.body.data.entries.map((e) => [e.rank, e.user.username, e.bestWpm]),
      [
        [3, 'alice_types', 112],
        [4, 'charlie_swift', 88],
      ]
    );
    assert.equal(allTimePage2.body.data.currentUser.rank, 3);
    assert.equal(allTimePage2.body.data.pagination.hasPrevPage, true);
    assert.equal(allTimePage2.body.data.pagination.hasNextPage, false);

    // 3. Invalid pagination & invalid date validation
    const invalidPage = await httpJson(server, '/api/leaderboards/daily?page=0');
    assert.equal(invalidPage.status, 400);
    assert.equal(invalidPage.body.error.code, 'VALIDATION_ERROR');

    const invalidLimit = await httpJson(server, '/api/leaderboards/all-time?limit=500');
    assert.equal(invalidLimit.status, 400);

    const invalidDate = await httpJson(server, '/api/leaderboards/daily?date=2026-02-30');
    assert.equal(invalidDate.status, 400);
  } finally {
    await server.close();
  }
});

test('Profile statistics & typing heatmap handle aggregations, zero-history users, privacy, and invalid params', async () => {
  const db = createInMemoryDatabase();
  await seedDatabase({ models: db, logger: { info: () => {} } });

  // Add an abandoned race + a zero-history user
  await db.RaceResult.create({
    _id: 'alice_abandoned',
    userId: 'seed_user_alice',
    wpm: 40,
    accuracy: 80,
    status: 'abandoned',
    completed: false,
    createdAt: utcTimestamp(0, 8, 0),
  });
  await db.User.create({
    _id: 'empty_user',
    username: 'newbie_no_races',
    displayName: 'Newbie',
    isProfilePublic: true,
  });

  const server = await setupServerWithDb(db);
  try {
    // 1. Alice stats (2 completed races: 112 WPM & 105 WPM; 1 abandoned race)
    const aliceStats = await httpJson(server, '/api/stats/profile/seed_user_alice');
    assert.equal(aliceStats.status, 200);
    assert.equal(aliceStats.body.data.statistics.totalRacesPlayed, 3);
    assert.equal(aliceStats.body.data.statistics.totalRacesCompleted, 2);
    assert.equal(aliceStats.body.data.statistics.highestWpm, 112);
    assert.equal(aliceStats.body.data.statistics.averageWpm, 108.5);
    assert.equal(aliceStats.body.data.statistics.bestAccuracy, 98.4);
    assert.equal(aliceStats.body.data.statistics.averageAccuracy, 97.8);
    assert.equal(aliceStats.body.data.statistics.totalWordsTyped, 108);
    assert.equal(aliceStats.body.data.statistics.allTimeRank, 2);
    assert.equal(aliceStats.body.data.statistics.dailyRank, 1);
    assert.equal(aliceStats.body.data.user.email, undefined);

    // 2. Zero race history user
    const emptyStats = await httpJson(server, '/api/stats/profile/empty_user');
    assert.equal(emptyStats.status, 200);
    assert.equal(emptyStats.body.data.statistics.totalRacesPlayed, 0);
    assert.equal(emptyStats.body.data.statistics.averageWpm, 0);
    assert.equal(emptyStats.body.data.statistics.allTimeRank, null);

    // 3. Privacy enforcement for private profile
    const privateBlocked = await httpJson(
      server,
      '/api/stats/profile/seed_user_diana_private',
      { headers: { Authorization: 'Bearer token-bob' } }
    );
    assert.equal(privateBlocked.status, 403);

    const privateOwner = await httpJson(
      server,
      '/api/stats/profile/seed_user_diana_private',
      { headers: { Authorization: 'Bearer token-diana' } }
    );
    assert.equal(privateOwner.status, 200);
    assert.equal(privateOwner.body.data.statistics.highestWpm, 130);

    // 4. Non-existent user -> 404
    const missingUser = await httpJson(server, '/api/stats/profile/does_not_exist');
    assert.equal(missingUser.status, 404);

    // 5. Heatmap aggregation with configurable range & zero-filled days
    const startKey = utcDateKey(6);
    const endKey = utcDateKey(0);
    const heatmap = await httpJson(
      server,
      `/api/stats/profile/seed_user_alice/heatmap?startDate=${startKey}&endDate=${endKey}`
    );
    assert.equal(heatmap.status, 200);
    assert.equal(heatmap.body.data.range.totalDays, 7);
    assert.equal(heatmap.body.data.days.length, 7);
    assert.equal(heatmap.body.data.summary.totalActivities, 3); // 2 today + 1 three days ago
    assert.equal(heatmap.body.data.summary.activeDays, 2);

    const todayEntry = heatmap.body.data.days.find((d) => d.date === endKey);
    assert.equal(todayEntry.count, 2);
    assert.equal(todayEntry.completedCount, 1);

    const zeroEntry = heatmap.body.data.days.find((d) => d.date === utcDateKey(5));
    assert.equal(zeroEntry.count, 0);
    assert.equal(zeroEntry.level, 0);

    // 6. Invalid heatmap date range & timezone
    const badRange = await httpJson(
      server,
      `/api/stats/profile/seed_user_alice/heatmap?startDate=${endKey}&endDate=${startKey}`
    );
    assert.equal(badRange.status, 400);

    const badTz = await httpJson(
      server,
      '/api/stats/profile/seed_user_alice/heatmap?days=7&timezone=Mars/Olympus'
    );
    assert.equal(badTz.status, 400);
  } finally {
    await server.close();
  }
});

test('Admin dashboard & flag review enforce strict authorization and complete review workflows without deleting user data', async () => {
  const db = createInMemoryDatabase();
  await seedDatabase({ models: db, logger: { info: () => {} } });

  const server = await setupServerWithDb(db);
  try {
    // 1. Unauthenticated -> 401
    const unauthDash = await httpJson(server, '/api/admin/dashboard');
    assert.equal(unauthDash.status, 401);

    // 2. Non-admin -> 403 (even when trying to spoof headers/body!)
    const nonAdminDash = await httpJson(server, '/api/admin/dashboard', {
      headers: {
        Authorization: 'Bearer token-alice',
        'x-admin': 'true',
      },
    });
    assert.equal(nonAdminDash.status, 403);

    const nonAdminReviewSpoof = await httpJson(
      server,
      '/api/admin/flags/seed_flag_pending_1/resolve',
      {
        method: 'PATCH',
        headers: {
          Authorization: 'Bearer token-alice',
          'x-admin': 'true',
        },
        body: JSON.stringify({ isAdmin: true, role: 'admin', resolutionNote: 'hack' }),
      }
    );
    assert.equal(nonAdminReviewSpoof.status, 403);

    // Banned admin -> 403
    const bannedAdmin = await httpJson(server, '/api/admin/dashboard', {
      headers: { Authorization: 'Bearer token-banned-admin' },
    });
    assert.equal(bannedAdmin.status, 403);

    // 3. Valid admin dashboard overview
    const adminDash = await httpJson(server, '/api/admin/dashboard?activeWindowDays=10', {
      headers: { Authorization: 'Bearer token-admin' },
    });
    assert.equal(adminDash.status, 200);
    assert.equal(adminDash.body.data.overview.users.totalUsers, 5);
    assert.equal(adminDash.body.data.overview.races.totalRaces, 7);
    assert.equal(adminDash.body.data.overview.races.flaggedRaces, 1);
    assert.equal(adminDash.body.data.overview.flags.total, 3);
    assert.equal(adminDash.body.data.overview.flags.pending, 1);
    assert.equal(adminDash.body.data.overview.flags.resolved, 1);
    assert.equal(adminDash.body.data.overview.flags.dismissed, 1);

    // 4. Filter flags list
    const pendingList = await httpJson(server, '/api/admin/flags?status=pending', {
      headers: { Authorization: 'Bearer token-admin' },
    });
    assert.equal(pendingList.status, 200);
    assert.equal(pendingList.body.data.flags.length, 1);
    assert.equal(pendingList.body.data.flags[0].flagId, 'seed_flag_pending_1');

    // Invalid filter -> 400
    const badFilter = await httpJson(server, '/api/admin/flags?status=invalid_state', {
      headers: { Authorization: 'Bearer token-admin' },
    });
    assert.equal(badFilter.status, 400);

    // 5. Flag detail view
    const detail = await httpJson(server, '/api/admin/flags/seed_flag_pending_1', {
      headers: { Authorization: 'Bearer token-admin' },
    });
    assert.equal(detail.status, 200);
    assert.equal(detail.body.data.flag.targetUser.username, 'charlie_swift');
    assert.equal(detail.body.data.flag.raceSummary.wpm, 245);

    // 6. Resolve pending flag (even if body tries to spoof reviewedBy, server uses req.user)
    const resolved = await httpJson(
      server,
      '/api/admin/flags/seed_flag_pending_1/resolve',
      {
        method: 'PATCH',
        headers: { Authorization: 'Bearer token-admin' },
        body: JSON.stringify({
          reviewedBy: 'spoofed_id',
          resolutionNote: 'Confirmed speed ceiling violation.',
        }),
      }
    );
    assert.equal(resolved.status, 200);
    assert.equal(resolved.body.data.flag.status, 'resolved');
    assert.equal(resolved.body.data.flag.reviewedBy, 'seed_admin_mod');
    assert.ok(resolved.body.data.flag.reviewedAt);
    assert.equal(
      resolved.body.data.flag.resolutionNote,
      'Confirmed speed ceiling violation.'
    );

    // 7. Re-reviewing already resolved flag returns 409 Conflict
    const reReview = await httpJson(
      server,
      '/api/admin/flags/seed_flag_pending_1/dismiss',
      {
        method: 'PATCH',
        headers: { Authorization: 'Bearer token-admin' },
        body: JSON.stringify({ resolutionNote: 'Too late' }),
      }
    );
    assert.equal(reReview.status, 409);

    // 8. Verify user data and race records were NOT deleted during review
    const charlie = await db.User.findOne({ _id: 'seed_user_charlie' });
    const flaggedRace = await db.RaceResult.findOne({ _id: 'seed_result_7_flagged' });
    assert.ok(charlie);
    assert.ok(flaggedRace);

    // 9. Create another pending flag and test dismiss workflow
    await db.Flag.create({
      _id: 'flag_to_dismiss',
      userId: 'seed_user_bob',
      reason: 'manual_report',
      severity: 'low',
      status: 'pending',
      createdAt: new Date(),
    });
    const dismissed = await httpJson(
      server,
      '/api/admin/flags/flag_to_dismiss/review',
      {
        method: 'PATCH',
        headers: { Authorization: 'Bearer token-admin' },
        body: JSON.stringify({ action: 'dismiss', resolutionNote: 'False alarm' }),
      }
    );
    assert.equal(dismissed.status, 200);
    assert.equal(dismissed.body.data.flag.status, 'dismissed');
    assert.equal(dismissed.body.data.flag.reviewedBy, 'seed_admin_mod');
  } finally {
    await server.close();
  }
});

test('Seed script is repeatable/idempotent and preserves existing records', async () => {
  const db = createInMemoryDatabase();
  await db.User.create({
    _id: 'preexisting_user',
    username: 'preexisting_member',
    email: 'existing@example.invalid',
  });

  const firstRun = await seedDatabase({ models: db, logger: { info: () => {} } });
  assert.equal(firstRun.users.inserted, 5);
  assert.equal(firstRun.raceResults.inserted, 7);
  assert.equal(firstRun.flags.inserted, 3);
  assert.equal(firstRun.prompts.inserted, 3);

  const secondRun = await seedDatabase({ models: db, logger: { info: () => {} } });
  assert.equal(secondRun.users.inserted, 0);
  assert.equal(secondRun.users.skipped, 5);
  assert.equal(secondRun.raceResults.inserted, 0);
  assert.equal(secondRun.flags.inserted, 0);
  assert.equal(secondRun.prompts.inserted, 0);

  // Pre-existing user must remain untouched
  const existing = await db.User.findOne({ _id: 'preexisting_user' });
  assert.ok(existing);
  assert.equal(await db.User.countDocuments({}), 6);
});

test('Edge cases: authenticated /me stats & heatmap, out-of-range pagination, rank endpoint, and invalid flag inputs', async () => {
  const db = createInMemoryDatabase();
  await seedDatabase({ models: db, logger: { info: () => {} } });

  const server = await setupServerWithDb(db);
  try {
    // /stats/me requires authentication
    const unauthMe = await httpJson(server, '/api/stats/me');
    assert.equal(unauthMe.status, 401);

    const authMe = await httpJson(server, '/api/stats/me', {
      headers: { Authorization: 'Bearer token-alice' },
    });
    assert.equal(authMe.status, 200);
    assert.equal(authMe.body.data.user.username, 'alice_types');

    // /stats/me/heatmap with days and valid IANA timezone
    const meHeatmap = await httpJson(
      server,
      '/api/stats/me/heatmap?days=5&timezone=Asia/Kolkata',
      { headers: { Authorization: 'Bearer token-alice' } }
    );
    assert.equal(meHeatmap.status, 200);
    assert.equal(meHeatmap.body.data.range.timezone, 'Asia/Kolkata');
    assert.equal(meHeatmap.body.data.days.length, 5);

    // Out-of-range page returns empty entries cleanly
    const farPage = await httpJson(server, '/api/leaderboards/all-time?page=99&limit=20');
    assert.equal(farPage.status, 200);
    assert.deepEqual(farPage.body.data.entries, []);
    assert.equal(farPage.body.data.pagination.page, 99);
    assert.equal(farPage.body.data.pagination.hasNextPage, false);

    // Rank endpoint & scope validation
    const rankRes = await httpJson(server, '/api/leaderboards/all-time/rank/seed_user_bob');
    assert.equal(rankRes.status, 200);
    assert.equal(rankRes.body.data.entry.rank, 1);

    const badScope = await httpJson(server, '/api/leaderboards/weekly/rank/seed_user_bob');
    assert.equal(badScope.status, 400);

    // Flag review error handling: 404, missing action, overlong note
    const missingFlag = await httpJson(server, '/api/admin/flags/unknown_flag_99', {
      headers: { Authorization: 'Bearer token-admin' },
    });
    assert.equal(missingFlag.status, 404);

    const missingAction = await httpJson(
      server,
      '/api/admin/flags/seed_flag_pending_1/review',
      {
        method: 'PATCH',
        headers: { Authorization: 'Bearer token-admin' },
        body: JSON.stringify({ resolutionNote: 'Missing decision' }),
      }
    );
    assert.equal(missingAction.status, 400);

    const longNote = await httpJson(
      server,
      '/api/admin/flags/seed_flag_pending_1/resolve',
      {
        method: 'PATCH',
        headers: { Authorization: 'Bearer token-admin' },
        body: JSON.stringify({ resolutionNote: 'x'.repeat(1001) }),
      }
    );
    assert.equal(longNote.status, 400);
  } finally {
    await server.close();
  }
});
