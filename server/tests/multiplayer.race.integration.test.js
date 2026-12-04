const { test, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { connectDB, disconnectDB } = require('../src/config/db');
const Room = require('../src/models/Room');
const Race = require('../src/models/Race');
const RaceResult = require('../src/models/RaceResult');
const roomManager = require('../src/services/room.manager');
const raceHandlers = require('../src/realtime/race.handlers');

let mongoServer;

before(async () => {
  mongoServer = await MongoMemoryServer.create();
  await connectDB(`${mongoServer.getUri()}typerace`);
});

afterEach(async () => {
  roomManager.clearAllTimers();
  raceHandlers.clearAllRaceTimers();
  await Room.deleteMany({});
  await Race.deleteMany({});
  await RaceResult.deleteMany({});
});

after(async () => {
  await disconnectDB();
  if (mongoServer) {
    await mongoServer.stop();
  }
});

function createMockIo(eventsLog) {
  return {
    to(roomCode) {
      return {
        emit(event, payload) {
          eventsLog.push({ roomCode, event, payload });
        },
      };
    },
  };
}

test('enforces readiness before starting 5-second countdown and supports cancel ready', async () => {
  const user1 = { userId: 'u1', username: 'Alice' };
  const user2 = { userId: 'u2', username: 'Bob' };
  const events = [];
  const io = createMockIo(events);

  const room = await roomManager.createRoom({ user: user1, mode: 'private', maxRacers: 4 });
  assert.equal(room.status, 'waiting');
  assert.equal(room.racers[0].ready, false);

  // Single player ready must not start race
  const singleReady = await roomManager.setRacerReady({
    code: room.code,
    user: user1,
    ready: true,
    onMatchmakingReady: async (state) => raceHandlers.startRaceForRoom(io, state),
  });
  assert.equal(singleReady.allReady, false);
  assert.equal(singleReady.room.racers[0].ready, true);
  assert.equal(events.length, 0);

  // Player 1 cancels ready
  const cancelledReady = await roomManager.setRacerReady({
    code: room.code,
    user: user1,
    ready: false,
  });
  assert.equal(cancelledReady.room.racers[0].ready, false);

  // Player 2 joins
  const joined = await roomManager.joinRoomByCode({ code: room.code, user: user2 });
  assert.equal(joined.room.racers.length, 2);
  assert.equal(joined.room.status, 'waiting');

  // Player 1 readies up -> still waiting for Player 2
  const p1Ready = await roomManager.setRacerReady({
    code: room.code,
    user: user1,
    ready: true,
    onMatchmakingReady: async (state) => raceHandlers.startRaceForRoom(io, state),
  });
  assert.equal(p1Ready.allReady, false);
  assert.equal(events.length, 0);

  // Player 2 readies up -> synchronized 5-second countdown starts
  const p2Ready = await roomManager.setRacerReady({
    code: room.code,
    user: user2,
    ready: true,
    onMatchmakingReady: async (state) => raceHandlers.startRaceForRoom(io, state),
  });
  assert.equal(p2Ready.allReady, true);
  assert.equal(p2Ready.room.status, 'countdown');

  const startEvents = events.filter((e) => e.event === 'race:start');
  assert.equal(startEvents.length, 1);
  assert.equal(startEvents[0].payload.countdownMs, 5000);
  assert.ok(startEvents[0].payload.startAt > startEvents[0].payload.serverTime);

  // Duplicate startRaceForRoom call must not create a second race
  const duplicate = await raceHandlers.startRaceForRoom(io, p2Ready.room);
  assert.equal(duplicate.raceId, startEvents[0].payload.raceId);
  assert.equal(events.filter((e) => e.event === 'race:start').length, 1);
});

test('readies the same finished room for a fresh race without overwriting prior race history', async () => {
  const user1 = { userId: 'again-host', username: 'Host' };
  const user2 = { userId: 'again-player', username: 'Player' };
  const io = createMockIo([]);
  const roomState = await roomManager.createRoom({ user: user1, mode: 'private', maxRacers: 4 });
  await roomManager.joinRoomByCode({ code: roomState.code, user: user2 });
  const previousRace = await Race.create({ roomId: roomState.roomId, targetText: 'Previous race remains saved', status: 'finished', startedAt: new Date(Date.now() - 5000), endedAt: new Date() });
  const previousResult = await RaceResult.create({ raceId: previousRace._id, userId: user1.userId, wpm: 42, rawWpm: 46, accuracy: 97, completed: true, status: 'completed' });
  await Room.updateOne({ code: roomState.code }, { $set: { status: 'finished', currentRaceId: previousRace._id } });

  const startAgain = async (state) => raceHandlers.startRaceForRoom(io, state, { countdownMs: 0, targetText: 'Fresh race passage' });
  const first = await roomManager.setRacerReady({ code: roomState.code, user: user1, ready: true, onMatchmakingReady: startAgain });
  assert.equal(first.allReady, false);
  assert.equal(first.room.status, 'waiting');
  const second = await roomManager.setRacerReady({ code: roomState.code, user: user2, ready: true, onMatchmakingReady: startAgain });
  assert.equal(second.allReady, true);
  assert.notEqual(second.room.currentRaceId, String(previousRace._id));
  assert.equal(await Race.countDocuments({ roomId: roomState.roomId }), 2);
  assert.equal((await Race.findById(previousRace._id)).targetText, 'Previous race remains saved');
  assert.ok(await RaceResult.findById(previousResult._id));
  assert.equal(raceHandlers.activeRaces.size, 1);
});

test('cancels countdown on disconnect and handles reconnect without duplicate players', async () => {
  const user1 = { userId: 'u1', username: 'Alice' };
  const user2 = { userId: 'u2', username: 'Bob' };
  const events = [];
  const io = createMockIo(events);

  const room = await roomManager.createRoom({ user: user1, mode: 'private' });
  await roomManager.joinRoomByCode({ code: room.code, user: user2 });

  const onMatchmakingReady = async (state) => raceHandlers.startRaceForRoom(io, state);
  const onCountdownCancelled = async (state, meta) => {
    await raceHandlers.cancelCountdownForRoom(io, state.code, meta.reason);
  };

  await roomManager.setRacerReady({ code: room.code, user: user1, ready: true, onMatchmakingReady });
  await roomManager.setRacerReady({ code: room.code, user: user2, ready: true, onMatchmakingReady });

  assert.ok(raceHandlers.findActiveRaceByRoomCode(room.code));

  // Player 2 disconnects before race starts -> countdown cancelled
  await roomManager.handleDisconnect({
    user: user2,
    onCountdownCancelled,
  });

  assert.equal(raceHandlers.findActiveRaceByRoomCode(room.code), null);
  const cancelEvents = events.filter((e) => e.event === 'race:cancelled');
  assert.equal(cancelEvents.length, 1);

  const updatedRoom = await roomManager.getRoomByCode(room.code);
  assert.equal(updatedRoom.status, 'waiting');
  assert.equal(updatedRoom.racers.length, 2);
  const bob = updatedRoom.racers.find((r) => r.userId === 'u2');
  assert.equal(bob.connected, false);
  assert.equal(bob.ready, false);

  // Reconnect must not duplicate player
  const reconnectedRooms = await roomManager.handleReconnect({ user: user2 });
  assert.equal(reconnectedRooms.length, 1);
  assert.equal(reconnectedRooms[0].racers.length, 2);
  assert.equal(reconnectedRooms[0].racers.find((r) => r.userId === 'u2').connected, true);
});

test('authorizes key batches, enforces start time, and emits server-ranked race results', async () => {
  const user1 = { userId: 'u1', username: 'Alice' };
  const user2 = { userId: 'u2', username: 'Bob' };
  const outsider = { userId: 'u3', username: 'Intruder' };
  const events = [];
  const io = createMockIo(events);

  const room = await roomManager.createRoom({ user: user1, mode: 'private' });
  await roomManager.joinRoomByCode({ code: room.code, user: user2 });
  const latestRoom = await roomManager.getRoomByCode(room.code);

  // Start with 5s countdown first to verify early typing rejection
  const countdownRace = await raceHandlers.startRaceForRoom(io, latestRoom, {
    countdownMs: 5000,
    targetText: 'hi',
  });
  const earlyAttempt = await raceHandlers.handleKeyBatch(io, user1, {
    raceId: countdownRace.raceId,
    seq: 0,
    keys: [{ k: 'h', t: 10 }],
  });
  assert.equal(earlyAttempt.ok, false);
  assert.match(earlyAttempt.error, /not started yet/i);

  await raceHandlers.cancelCountdownForRoom(io, room.code, 'reset for immediate race test');

  // Start immediate race (countdownMs: 0)
  const liveRace = await raceHandlers.startRaceForRoom(io, latestRoom, {
    countdownMs: 0,
    targetText: 'hi',
  });

  // Outsider cannot submit keys
  const outsiderAttempt = await raceHandlers.handleKeyBatch(io, outsider, {
    raceId: liveRace.raceId,
    seq: 0,
    keys: [{ k: 'h', t: 10 }],
  });
  assert.equal(outsiderAttempt.ok, false);
  assert.match(outsiderAttempt.error, /not a participant/i);

  // Both participants complete the passage
  const p1Finish = await raceHandlers.handleKeyBatch(io, user1, {
    raceId: liveRace.raceId,
    seq: 0,
    keys: [
      { k: 'h', t: 120 },
      { k: 'i', t: 240 },
    ],
  });
  assert.equal(p1Finish.ok, true);
  assert.equal(p1Finish.progress.isFinished, true);

  const p2Finish = await raceHandlers.handleKeyBatch(io, user2, {
    raceId: liveRace.raceId,
    seq: 0,
    keys: [
      { k: 'h', t: 200 },
      { k: 'i', t: 450 },
    ],
  });
  assert.equal(p2Finish.ok, true);
  assert.equal(p2Finish.progress.isFinished, true);

  const resultEvents = events.filter((e) => e.event === 'race:result');
  assert.equal(resultEvents.length, 1);
  assert.equal(resultEvents[0].payload.results.length, 2);
  assert.equal(resultEvents[0].payload.results[0].place, 1);
  assert.equal(resultEvents[0].payload.results[0].userId, 'u1');
  assert.equal(resultEvents[0].payload.results[1].place, 2);
  assert.equal(resultEvents[0].payload.results[1].userId, 'u2');
  const winnerReport = resultEvents[0].payload.results[0];
  assert.equal(winnerReport.typedCharacters, 2);
  assert.equal(winnerReport.completionStatus, 'completed');
  assert.equal(typeof winnerReport.score, 'number');
  assert.equal(typeof winnerReport.correctCharacters, 'number');
  assert.equal(await RaceResult.countDocuments({ raceId: new mongoose.Types.ObjectId(liveRace.raceId) }), 2);
  const lateProgress = await raceHandlers.handleKeyBatch(io, user1, {
    raceId: liveRace.raceId, seq: 1, keys: [{ k: 'x', t: 600 }],
  });
  assert.equal(lateProgress.ok, false);
});
