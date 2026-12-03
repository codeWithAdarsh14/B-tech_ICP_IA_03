const roomManager = require('../services/room.manager');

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
  const { onMatchmakingReady } = options;

  const syncReconnectedRooms = async () => {
    if (!socket.user) {
      return;
    }
    try {
      const rooms = await roomManager.handleReconnect({ user: socket.user });
      for (const roomState of rooms) {
        socket.join(roomState.code);
        emitRoomState(io, roomState);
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
