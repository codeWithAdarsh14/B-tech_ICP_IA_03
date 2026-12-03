const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { connectDB, disconnectDB } = require('../src/config/db');
const Room = require('../src/models/Room');
const Race = require('../src/models/Race');
const RaceResult = require('../src/models/RaceResult');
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
