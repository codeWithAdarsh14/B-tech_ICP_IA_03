const crypto = require('crypto');
const Room = require('../models/Room');

const MAX_ROOM_SIZE = Math.min(8, Math.max(2, Number(process.env.MAX_ROOM_SIZE) || 8));
const MATCHMAKING_TIMEOUT_MS = 10000;
const RECONNECT_GRACE_MS = 15000;
const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM_CODE_LENGTH = 6;

const matchmakingTimers = new Map();
const matchmakingTriggered = new Set();
const reconnectTimers = new Map();

const normalizeUser = (user) => {
  if (!user || typeof user !== 'object') {
    throw new Error('Authenticated socket.user is required.');
  }

  const rawId = user.id ?? user._id ?? user.userId;
  if (!rawId) {
    throw new Error('Authenticated user id is required.');
  }

  return {
    userId: String(rawId),
    username: String(user.username || user.displayName || 'Player').trim().slice(0, 64) || 'Player',
    isGuest: Boolean(user.isGuest || user.role === 'guest'),
  };
};

const generateRoomCode = () => {
  const bytes = crypto.randomBytes(ROOM_CODE_LENGTH);
  let code = '';
  for (let i = 0; i < ROOM_CODE_LENGTH; i += 1) {
    code += ROOM_CODE_ALPHABET[bytes[i] % ROOM_CODE_ALPHABET.length];
  }
  return code;
};

const generateUniqueRoomCode = async (maxAttempts = 10) => {
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const code = generateRoomCode();
    const existing = await Room.exists({ code });
    if (!existing) {
      return code;
    }
  }
  throw new Error('Failed to generate a unique room code.');
};

const clearMatchmakingTimer = (code) => {
  const timer = matchmakingTimers.get(code);
  if (timer) {
    clearTimeout(timer);
    matchmakingTimers.delete(code);
  }
  matchmakingTriggered.delete(code);
};

const clearRoomReconnectTimers = (code) => {
  const prefix = `${code}:`;
  for (const [key, timer] of reconnectTimers.entries()) {
    if (key.startsWith(prefix)) {
      clearTimeout(timer);
      reconnectTimers.delete(key);
    }
  }
};

const clearAllTimers = () => {
  for (const timer of matchmakingTimers.values()) {
    clearTimeout(timer);
  }
  matchmakingTimers.clear();
  matchmakingTriggered.clear();

  for (const timer of reconnectTimers.values()) {
    clearTimeout(timer);
  }
  reconnectTimers.clear();
};

const reconnectKey = (code, userId) => `${code}:${userId}`;

const clearReconnectTimer = (code, userId) => {
  const key = reconnectKey(code, userId);
  const timer = reconnectTimers.get(key);
  if (timer) {
    clearTimeout(timer);
    reconnectTimers.delete(key);
  }
};

const sanitizeRoomState = (room) => {
  if (!room) {
    return null;
  }

  const plain = typeof room.toObject === 'function' ? room.toObject() : room;

  return {
    roomId: String(plain._id),
    code: plain.code,
    hostId: String(plain.hostId),
    mode: plain.mode,
    status: plain.status,
    maxRacers: plain.maxRacers,
    currentRaceId: plain.currentRaceId ? String(plain.currentRaceId) : null,
    racers: Array.isArray(plain.racers)
      ? plain.racers.map((racer) => ({
          userId: String(racer.userId),
          username: racer.username,
          connected: Boolean(racer.connected),
          joinedAt: racer.joinedAt,
        }))
      : [],
    createdAt: plain.createdAt,
    updatedAt: plain.updatedAt,
  };
};

const triggerMatchmakingOnce = async (roomState, onMatchmakingReady, meta) => {
  if (!roomState || !roomState.code || matchmakingTriggered.has(roomState.code)) {
    return;
  }
  matchmakingTriggered.add(roomState.code);
  const timer = matchmakingTimers.get(roomState.code);
  if (timer) {
    clearTimeout(timer);
    matchmakingTimers.delete(roomState.code);
  }
  if (typeof onMatchmakingReady === 'function') {
    await onMatchmakingReady(roomState, meta);
  }
};

const scheduleMatchmakingTimeout = (code, onMatchmakingReady) => {
  if (matchmakingTimers.has(code) || matchmakingTriggered.has(code)) {
    return;
  }

  const timer = setTimeout(async () => {
    matchmakingTimers.delete(code);
    try {
      const room = await Room.findOne({ code });
      if (!room || room.status !== 'waiting' || room.racers.length === 0) {
        return;
      }

      await triggerMatchmakingOnce(sanitizeRoomState(room), onMatchmakingReady, {
        isSinglePlayerGhost: room.racers.length === 1,
      });
    } catch (err) {
      if (typeof onMatchmakingReady === 'function') {
        onMatchmakingReady(null, { error: err });
      }
    }
  }, MATCHMAKING_TIMEOUT_MS);

  matchmakingTimers.set(code, timer);
};

const createRoom = async ({ user, mode = 'private', maxRacers = MAX_ROOM_SIZE, onMatchmakingReady }) => {
  const actor = normalizeUser(user);
  const safeMode = mode === 'public' ? 'public' : 'private';
  const clampedMax = Math.min(MAX_ROOM_SIZE, Math.max(2, Number(maxRacers) || MAX_ROOM_SIZE));
  const code = await generateUniqueRoomCode();

  const room = await Room.create({
    code,
    hostId: actor.userId,
    mode: safeMode,
    status: 'waiting',
    maxRacers: clampedMax,
    racers: [
      {
        userId: actor.userId,
        username: actor.username,
        connected: true,
        joinedAt: new Date(),
      },
    ],
  });

  if (safeMode === 'public') {
    scheduleMatchmakingTimeout(room.code, onMatchmakingReady);
  }

  return sanitizeRoomState(room);
};

const joinRoomByCode = async ({ code, user, onMatchmakingReady }) => {
  const actor = normalizeUser(user);
  const normalizedCode = typeof code === 'string' ? code.trim().toUpperCase() : '';

  if (!normalizedCode) {
    throw new Error('Room code is required.');
  }

  const room = await Room.findOne({ code: normalizedCode });
  if (!room) {
    throw new Error('Room not found.');
  }

  if (room.status === 'finished') {
    throw new Error('Room has already finished.');
  }

  const existingIndex = room.racers.findIndex(
    (racer) => String(racer.userId) === actor.userId
  );

  if (existingIndex !== -1) {
    clearReconnectTimer(room.code, actor.userId);
    room.racers[existingIndex].connected = true;
    room.racers[existingIndex].username = actor.username;
    await room.save();

    return {
      room: sanitizeRoomState(room),
      reconnected: true,
    };
  }

  if (room.status !== 'waiting') {
    throw new Error('Race already in progress.');
  }

  if (room.racers.length >= room.maxRacers || room.racers.length >= MAX_ROOM_SIZE) {
    throw new Error('Room is full.');
  }

  room.racers.push({
    userId: actor.userId,
    username: actor.username,
    connected: true,
    joinedAt: new Date(),
  });

  await room.save();

  const state = sanitizeRoomState(room);

  if (room.mode === 'public' && room.racers.length >= room.maxRacers) {
    await triggerMatchmakingOnce(state, onMatchmakingReady, {
      isSinglePlayerGhost: false,
      roomFull: true,
    });
  }

  return {
    room: state,
    reconnected: false,
  };
};

const findOrCreatePublicRoom = async ({ user, mode = 'public', onMatchmakingReady }) => {
  const actor = normalizeUser(user);
  const safeMode = mode === 'public' ? 'public' : 'public';

  const existingUserRoom = await Room.findOne({
    mode: safeMode,
    status: { $in: ['waiting', 'countdown', 'racing'] },
    'racers.userId': actor.userId,
  }).sort({ createdAt: -1 });

  if (existingUserRoom) {
    const idx = existingUserRoom.racers.findIndex(
      (racer) => String(racer.userId) === actor.userId
    );
    if (idx !== -1) {
      clearReconnectTimer(existingUserRoom.code, actor.userId);
      existingUserRoom.racers[idx].connected = true;
      existingUserRoom.racers[idx].username = actor.username;
      await existingUserRoom.save();
    }
    return {
      room: sanitizeRoomState(existingUserRoom),
      created: false,
      reconnected: true,
    };
  }

  const waitingRooms = await Room.find({
    mode: safeMode,
    status: 'waiting',
  }).sort({ createdAt: 1 });

  for (const candidate of waitingRooms) {
    if (candidate.racers.length < candidate.maxRacers && candidate.racers.length < MAX_ROOM_SIZE) {
      candidate.racers.push({
        userId: actor.userId,
        username: actor.username,
        connected: true,
        joinedAt: new Date(),
      });
      await candidate.save();

      const state = sanitizeRoomState(candidate);
      if (candidate.racers.length >= candidate.maxRacers) {
        await triggerMatchmakingOnce(state, onMatchmakingReady, {
          isSinglePlayerGhost: false,
          roomFull: true,
        });
      }

      return {
        room: state,
        created: false,
        reconnected: false,
      };
    }
  }

  const createdRoom = await createRoom({
    user: actor,
    mode: safeMode,
    maxRacers: MAX_ROOM_SIZE,
    onMatchmakingReady,
  });

  return {
    room: createdRoom,
    created: true,
    reconnected: false,
  };
};

const leaveRoom = async ({ code, user }) => {
  const actor = normalizeUser(user);
  const normalizedCode = typeof code === 'string' ? code.trim().toUpperCase() : '';

  if (!normalizedCode) {
    throw new Error('Room code is required.');
  }

  const room = await Room.findOne({ code: normalizedCode });
  if (!room) {
    return null;
  }

  clearReconnectTimer(room.code, actor.userId);

  const racerIndex = room.racers.findIndex(
    (racer) => String(racer.userId) === actor.userId
  );

  if (racerIndex === -1) {
    return sanitizeRoomState(room);
  }

  if (room.status === 'waiting') {
    room.racers.splice(racerIndex, 1);
    if (room.racers.length === 0) {
      clearMatchmakingTimer(room.code);
      clearRoomReconnectTimers(room.code);
      room.status = 'finished';
    } else if (String(room.hostId) === actor.userId) {
      room.hostId = room.racers[0].userId;
    }
  } else {
    room.racers[racerIndex].connected = false;
  }

  await room.save();
  return sanitizeRoomState(room);
};

const handleDisconnect = async ({ user, onRoomUpdated, onGraceExpired }) => {
  const actor = normalizeUser(user);

  const activeRooms = await Room.find({
    status: { $in: ['waiting', 'countdown', 'racing'] },
    'racers.userId': actor.userId,
  });

  const updatedStates = [];

  for (const room of activeRooms) {
    const idx = room.racers.findIndex((racer) => String(racer.userId) === actor.userId);
    if (idx === -1) {
      continue;
    }

    room.racers[idx].connected = false;
    await room.save();

    const state = sanitizeRoomState(room);
    updatedStates.push(state);

    if (typeof onRoomUpdated === 'function') {
      await onRoomUpdated(state);
    }

    clearReconnectTimer(room.code, actor.userId);
    const timer = setTimeout(async () => {
      reconnectTimers.delete(reconnectKey(room.code, actor.userId));
      try {
        const latestRoom = await Room.findOne({ code: room.code });
        if (!latestRoom) {
          return;
        }
        const latestIdx = latestRoom.racers.findIndex(
          (racer) => String(racer.userId) === actor.userId
        );
        if (latestIdx === -1 || latestRoom.racers[latestIdx].connected) {
          return;
        }

        if (latestRoom.status === 'waiting') {
          latestRoom.racers.splice(latestIdx, 1);
          if (latestRoom.racers.length === 0) {
            clearMatchmakingTimer(latestRoom.code);
            latestRoom.status = 'finished';
          } else if (String(latestRoom.hostId) === actor.userId) {
            latestRoom.hostId = latestRoom.racers[0].userId;
          }
          await latestRoom.save();
        }

        const latestState = sanitizeRoomState(latestRoom);
        if (typeof onGraceExpired === 'function') {
          await onGraceExpired(latestState, actor.userId);
        }
      } catch (err) {
        if (typeof onGraceExpired === 'function') {
          await onGraceExpired(null, actor.userId, err);
        }
      }
    }, RECONNECT_GRACE_MS);

    reconnectTimers.set(reconnectKey(room.code, actor.userId), timer);
  }

  return updatedStates;
};

const handleReconnect = async ({ user }) => {
  const actor = normalizeUser(user);

  const activeRooms = await Room.find({
    status: { $in: ['waiting', 'countdown', 'racing'] },
    'racers.userId': actor.userId,
  });

  const reconnectedStates = [];

  for (const room of activeRooms) {
    const idx = room.racers.findIndex((racer) => String(racer.userId) === actor.userId);
    if (idx === -1) {
      continue;
    }

    clearReconnectTimer(room.code, actor.userId);
    room.racers[idx].connected = true;
    room.racers[idx].username = actor.username;
    await room.save();

    reconnectedStates.push(sanitizeRoomState(room));
  }

  return reconnectedStates;
};

const getRoomByCode = async (code) => {
  const normalizedCode = typeof code === 'string' ? code.trim().toUpperCase() : '';
  if (!normalizedCode) {
    return null;
  }
  const room = await Room.findOne({ code: normalizedCode });
  return sanitizeRoomState(room);
};

module.exports = {
  MAX_ROOM_SIZE,
  MATCHMAKING_TIMEOUT_MS,
  RECONNECT_GRACE_MS,
  normalizeUser,
  generateRoomCode,
  generateUniqueRoomCode,
  sanitizeRoomState,
  clearMatchmakingTimer,
  clearReconnectTimer,
  clearRoomReconnectTimers,
  clearAllTimers,
  createRoom,
  joinRoomByCode,
  findOrCreatePublicRoom,
  leaveRoom,
  handleDisconnect,
  handleReconnect,
  getRoomByCode,
};
