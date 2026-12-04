const roomManager = require('../services/room.manager');
const Race = require('../models/Race');
const RaceResult = require('../models/RaceResult');

async function emitStoredRaceResult(socket, roomState) {
  if (!roomState || roomState.status !== 'finished' || !roomState.currentRaceId) return;
  const race = await Race.findById(roomState.currentRaceId).lean();
  if (!race || race.status !== 'finished') return;
  const rows = await RaceResult.find({ raceId: race._id, isDeleted: { $ne: true } }).sort({ placement: 1, completedAt: 1 }).lean();
  socket.emit('race:result', {
    raceId: String(race._id), roomCode: roomState.code,
    endedAt: race.endedAt ? new Date(race.endedAt).getTime() : Date.now(),
    results: rows.map((row) => ({
      userId: String(row.userId), username: row.playerName || 'Player', avatar: row.avatar || null,
      isGuest: Boolean(row.isGuest), place: row.placement, netWpm: row.wpm,
      grossWpm: row.rawWpm, accuracy: row.accuracy, timeMs: row.durationMs || 0,
      isFinished: row.status === 'completed', completionStatus: row.status,
      completedAt: row.finishedAt || null, finishTimeMs: row.finishedAt ? new Date(row.finishedAt).getTime() : null,
      flagged: row.isFlagged, reasons: row.flagReasons || [], score: row.score || 0,
      typedCharacters: row.typedCharacters || 0, totalCharacters: row.typedCharacters || 0,
      correctCharacters: row.correctCharacters || 0, incorrectCharacters: row.incorrectCharacters || 0,
      errors: row.errorCount || 0, totalErrors: row.errorCount || 0, wordsCompleted: row.wordsTyped || 0,
      personalBests: row.personalBests || {}, isPersonalBest: Object.values(row.personalBests || {}).some(Boolean),
    })),
  });
}

const emitRoomState = (io, roomState) => {
  if (!io || !roomState || !roomState.code) {
    return;
  }
  io.to(roomState.code).emit('room:state', roomState);
};

const respond = (ack, payload) => {
  if (typeof ack === 'function') {
    ack(payload);
  }
};

const registerRoomHandlers = (io, socket, options = {}) => {
  const { onMatchmakingReady, onCountdownCancelled, getActiveRaceSnapshot } = options;

  const emitSnapshotIfActive = (roomCode) => {
    if (typeof getActiveRaceSnapshot !== 'function' || !roomCode) {
      return;
    }
    const snapshot = getActiveRaceSnapshot(roomCode);
    if (!snapshot) {
      return;
    }
    if (snapshot.raceStart) {
      socket.emit('race:start', snapshot.raceStart);
    }
    if (snapshot.raceProgress && Array.isArray(snapshot.raceProgress.racers)) {
      socket.emit('race:progress', snapshot.raceProgress);
    }
  };

  const syncReconnectedRooms = async () => {
    if (!socket.user) {
      return;
    }
    try {
      const rooms = await roomManager.handleReconnect({ user: socket.user });
      for (const roomState of rooms) {
        socket.join(roomState.code);
        emitRoomState(io, roomState);
        if (roomState.status === 'countdown' || roomState.status === 'racing') {
          emitSnapshotIfActive(roomState.code);
        } else if (roomState.status === 'finished') {
          await emitStoredRaceResult(socket, roomState);
        }
      }
    } catch (_err) {
      return;
    }
  };

  syncReconnectedRooms();

  socket.on('room:quick', async (payload = {}, ack) => {
    try {
      const mode = payload && payload.mode === 'public' ? 'public' : 'public';
      const result = await roomManager.findOrCreatePublicRoom({
        user: socket.user,
        mode,
        onMatchmakingReady,
      });

      socket.join(result.room.code);
      emitRoomState(io, result.room);
      respond(ack, { ok: true, ...result });
    } catch (err) {
      respond(ack, { ok: false, error: err.message });
    }
  });

  socket.on('room:create', async (payload = {}, ack) => {
    try {
      const mode = payload && payload.mode === 'public' ? 'public' : 'private';
      const room = await roomManager.createRoom({
        user: socket.user,
        mode,
        maxRacers: payload && payload.maxRacers,
        onMatchmakingReady,
      });

      socket.join(room.code);
      emitRoomState(io, room);
      respond(ack, { ok: true, room });
    } catch (err) {
      respond(ack, { ok: false, error: err.message });
    }
  });

  socket.on('room:join', async (payload = {}, ack) => {
    try {
      const code = payload && (payload.code || payload.roomCode);
      const result = await roomManager.joinRoomByCode({
        code,
        user: socket.user,
        onMatchmakingReady,
      });

      socket.join(result.room.code);
      emitRoomState(io, result.room);
      if (result.reconnected && (result.room.status === 'countdown' || result.room.status === 'racing')) {
        emitSnapshotIfActive(result.room.code);
      } else if (result.reconnected && result.room.status === 'finished') {
        await emitStoredRaceResult(socket, result.room);
      }
      respond(ack, { ok: true, ...result });
    } catch (err) {
      respond(ack, { ok: false, error: err.message });
    }
  });

  socket.on('room:ready', async (payload = {}, ack) => {
    try {
      const code = payload && (payload.code || payload.roomCode);
      const ready = payload && payload.ready !== undefined ? Boolean(payload.ready) : true;
      const result = await roomManager.setRacerReady({
        code,
        user: socket.user,
        ready,
        onMatchmakingReady,
        onCountdownCancelled,
      });

      if (result.room && result.room.code) {
        socket.join(result.room.code);
        emitRoomState(io, result.room);
      }
      respond(ack, { ok: true, ...result });
    } catch (err) {
      respond(ack, { ok: false, error: err.message });
    }
  });

  socket.on('room:leave', async (payload = {}, ack) => {
    try {
      const code = payload && (payload.code || payload.roomCode);
      const roomState = await roomManager.leaveRoom({
        code,
        user: socket.user,
        onCountdownCancelled,
      });

      if (roomState && roomState.code) {
        socket.leave(roomState.code);
        emitRoomState(io, roomState);
      }

      respond(ack, { ok: true, room: roomState });
    } catch (err) {
      respond(ack, { ok: false, error: err.message });
    }
  });

  socket.on('disconnect', async () => {
    if (!socket.user) {
      return;
    }

    try {
      await roomManager.handleDisconnect({
        user: socket.user,
        onRoomUpdated: (roomState) => emitRoomState(io, roomState),
        onCountdownCancelled,
        onGraceExpired: (roomState) => {
          if (roomState) {
            emitRoomState(io, roomState);
          }
        },
      });
    } catch (_err) {
      return;
    }
  });
};

module.exports = {
  emitRoomState,
  registerRoomHandlers,
};
