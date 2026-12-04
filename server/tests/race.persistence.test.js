const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { connectDB, disconnectDB } = require('../src/config/db');
const Room = require('../src/models/Room');
const Race = require('../src/models/Race');
const RaceResult = require('../src/models/RaceResult');
const Achievement = require('../src/models/Achievement');
const User = require('../src/models/User');
const scoringService = require('../src/services/scoring.service');
const { unlockRaceAchievements } = require('../src/services/achievement.service');
const { createProfileStatsService } = require('../src/services/profileStats.service');
const { createLeaderboardService } = require('../src/services/leaderboard.service');
const raceHandlers = require('../src/realtime/race.handlers');

let mongoServer;

after(async () => {
  raceHandlers.clearAllRaceTimers();
  raceHandlers.activeRaces.clear();
  await disconnectDB();
  if (mongoServer) await mongoServer.stop();
});

async function createFinalizingRace() {
  const suffix = crypto.randomBytes(5).toString('hex').toUpperCase();
  const roomCode = `R${suffix}`;
  const userId = `guest_${suffix.toLowerCase()}`;
  const room = await Room.create({
    code: roomCode,
    hostId: userId,
    mode: 'private',
    status: 'racing',
    racers: [{ userId, username: 'test_guest', connected: true }],
  });
  const race = await Race.create({
    roomId: room._id,
    targetText: 'The test race stays saved.',
    status: 'racing',
    startedAt: new Date(Date.now() - 1000),
  });
  const raceId = String(race._id);
  raceHandlers.activeRaces.set(raceId, {
    raceId,
    roomId: String(room._id),
    roomCode,
    targetText: race.targetText,
    startAt: Date.now() - 1000,
    status: 'racing',
    racers: new Map([
      [userId, {
        userId,
        username: 'test_guest',
        isGuest: true,
        batches: new Map(),
        telemetry: { hasPaste: false, pasteCount: 0, hasBlur: false, blurCount: 0 },
        isFinished: false,
        finishTimeMs: null,
      }],
    ]),
    finalizing: false,
    persistenceAttempts: 0,
  });
  return { race, room, raceId, roomCode };
}

function createSocketSpy() {
  const events = [];
  return {
    events,
    io: {
      to(roomCode) {
        return {
          emit(event, payload) {
            events.push({ roomCode, event, payload });
          },
        };
      },
    },
  };
}

test('persists race/player results idempotently before emitting race:result', async () => {
  mongoServer = await MongoMemoryServer.create();
  await connectDB(mongoServer.getUri());
  await RaceResult.init();

  const { race, room, raceId, roomCode } = await createFinalizingRace();
  const { events, io } = createSocketSpy();
  const result = await raceHandlers.finalizeRace(io, raceId);

  assert.ok(result);
  assert.equal(events.filter((event) => event.event === 'race:result').length, 1);
  const savedResult = await RaceResult.findOne({ raceId: race._id });
  assert.ok(savedResult);
  assert.equal(await RaceResult.countDocuments({ raceId: race._id }), 1);
  await assert.rejects(
    RaceResult.create({
      raceId: race._id,
      userId: savedResult.userId,
      wpm: 0,
      accuracy: 0,
    }),
    (error) => error && error.code === 11000
  );
  assert.equal((await Race.findById(race._id)).status, 'finished');
  assert.equal((await Room.findById(room._id)).status, 'finished');

  // A duplicate completion request is a no-op after the committed result event.
  assert.equal(await raceHandlers.finalizeRace(io, raceId), null);
  assert.equal(await RaceResult.countDocuments({ raceId: race._id }), 1);
  assert.equal(events.filter((event) => event.event === 'race:result').length, 1);
  assert.equal(events[0].roomCode, roomCode);
});

test('does not emit a successful race result after a database write failure and retries', async () => {
  const { race, raceId } = await createFinalizingRace();
  const { events, io } = createSocketSpy();
  const originalFindOneAndUpdate = RaceResult.findOneAndUpdate;

  RaceResult.findOneAndUpdate = () => Promise.reject(new Error('test-only database failure'));
  try {
    assert.equal(await raceHandlers.finalizeRace(io, raceId), null);
  } finally {
    RaceResult.findOneAndUpdate = originalFindOneAndUpdate;
  }

  assert.equal(events.some((event) => event.event === 'race:result'), false);
  assert.equal(events.filter((event) => event.event === 'race:persistence:error').length, 1);
  assert.equal(events[0].payload.retrying, true);

  // Retry directly after restoring the database operation; the scheduled retry is cleared by finalization.
  const result = await raceHandlers.finalizeRace(io, raceId);
  assert.ok(result);
  assert.equal(await RaceResult.countDocuments({ raceId: race._id }), 1);
  assert.equal(events.filter((event) => event.event === 'race:result').length, 1);
});

test('shares rank positions for equal verified standings', () => {
  const scores = scoringService.rankRacers([
    { racerId: 'a', isFinished: true, finishTimeMs: 5000, durationMs: 5000, netWpm: 50, grossWpm: 55, accuracy: 98 },
    { racerId: 'b', isFinished: true, finishTimeMs: 5000, durationMs: 5000, netWpm: 50, grossWpm: 55, accuracy: 98 },
    { racerId: 'c', isFinished: true, finishTimeMs: 6000, durationMs: 6000, netWpm: 49, grossWpm: 54, accuracy: 97 },
  ]);
  assert.deepEqual(scores.map((row) => row.placement), [1, 1, 3]);
});

test('persists achievement unlocks once from registered-user race history', async () => {
  const suffix = crypto.randomBytes(5).toString('hex');
  const user = await User.create({ username: `ach_${suffix}`, email: `${suffix}@example.test`, passwordHash: 'test-hash' });
  const race = await Race.create({ roomId: (await Room.create({
    code: `A${suffix.slice(0, 5).toUpperCase()}`, hostId: `guest_${suffix}`, mode: 'private', status: 'finished',
    racers: [{ userId: `guest_${suffix}`, username: 'guest', connected: true }],
  }))._id, targetText: 'Achievement test passage', status: 'finished' });
  await RaceResult.create({
    raceId: race._id, userId: user._id, wpm: 101, rawWpm: 110, accuracy: 100, placement: 1,
    completed: true, status: 'completed', isFlagged: false, disqualified: false,
    personalBests: { netWpm: true, rawWpm: true, accuracy: true }, completedAt: new Date(),
  });
  const first = await unlockRaceAchievements({ userId: user._id, raceId: race._id, RaceResult, Achievement });
  const second = await unlockRaceAchievements({ userId: user._id, raceId: race._id, RaceResult, Achievement });
  assert.ok(first.some((item) => item.key === 'first_sprint'));
  assert.ok(first.some((item) => item.key === 'speed_legend'));
  assert.ok(first.some((item) => item.key === 'first_victory'));
  assert.deepEqual(second, []);
  assert.equal(await Achievement.countDocuments({ userId: user._id }), first.length);
});

test('serves persisted race history and owner-authorized race comparison reports', async () => {
  const suffix = crypto.randomBytes(5).toString('hex');
  const user = await User.create({ username: `hist_${suffix}`, email: `hist_${suffix}@example.test`, passwordHash: 'test-hash' });
  const other = await User.create({ username: `othr_${suffix}`, email: `othr_${suffix}@example.test`, passwordHash: 'test-hash' });
  const outsider = await User.create({ username: `out_${suffix}`, email: `out_${suffix}@example.test`, passwordHash: 'test-hash' });
  const room = await Room.create({ code: `H${suffix.slice(0, 5).toUpperCase()}`, hostId: String(user._id), mode: 'private', status: 'finished', racers: [{ userId: String(user._id), username: user.username, connected: true }] });
  const race = await Race.create({ roomId: room._id, targetText: 'History report passage', status: 'finished', startedAt: new Date(Date.now() - 10000), endedAt: new Date() });
  await RaceResult.create({ raceId: race._id, roomId: room._id, roomCode: room.code, userId: user._id, playerName: user.username, wpm: 51, rawWpm: 57, accuracy: 98, placement: 1, score: 708, completed: true, status: 'completed', completedAt: new Date() });
  await RaceResult.create({ raceId: race._id, roomId: room._id, roomCode: room.code, userId: other._id, playerName: other.username, wpm: 45, rawWpm: 50, accuracy: 96, placement: 2, score: 546, completed: true, status: 'completed', completedAt: new Date() });

  const global = await createLeaderboardService().getAllTimeLeaderboard({ page: 1, limit: 20, search: user.username });
  assert.equal(global.entries.length, 1);
  assert.equal(global.entries[0].totalRaces, 1);
  assert.equal(global.entries[0].totalWins, 1);
  assert.equal(global.entries[0].totalScore, 708);

  const service = createProfileStatsService();
  const history = await service.getRaceHistory({ userId: String(user._id), requester: user, limit: 10 });
  assert.equal(history.entries.length, 1);
  assert.equal(history.entries[0].raceId, String(race._id));
  const report = await service.getRaceReport({ userId: String(user._id), requester: user, raceId: String(race._id) });
  assert.equal(report.results.length, 2);
  assert.equal(report.results[0].username, user.username);
  await assert.rejects(service.getRaceReport({ userId: String(outsider._id), requester: outsider, raceId: String(race._id) }), /Race result not found/);
});
