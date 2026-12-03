const http = require('http');
const { Server } = require('socket.io');
const env = require('./config/env');
const { connectDB, disconnectDB } = require('./config/db');
const app = require('./app');
const { socketAuthMiddleware } = require('./middlewares/auth.middleware');
const roomManager = require('./services/room.manager');
const { registerRoomHandlers } = require('./realtime/rooms.handlers');
const raceHandlers = require('./realtime/race.handlers');

function createRealtimeServer(httpServer) {
  const io = new Server(httpServer, {
    cors: {
      origin: env.corsOriginValidator,
      methods: ['GET', 'POST'],
      credentials: true,
    },
  });

  // Shared authentication middleware for all Socket.IO connections
  io.use(socketAuthMiddleware);

  io.on('connection', (socket) => {
    socket.emit('auth:verified', {
      userId: socket.user.userId,
      username: socket.user.username,
      role: socket.user.role,
      isGuest: socket.user.isGuest,
    });

    registerRoomHandlers(io, socket, {
      onMatchmakingReady: async (roomState, meta = {}) => {
        if (!roomState || meta.error) {
          return;
        }
        await raceHandlers.startRaceForRoom(io, roomState);
      },
      onCountdownCancelled: async (roomState, meta = {}) => {
        if (!roomState || !roomState.code) {
          return;
        }
        await raceHandlers.cancelCountdownForRoom(io, roomState.code, meta.reason);
      },
      getActiveRaceSnapshot: (roomCode) => raceHandlers.getActiveRaceSnapshotForRoom(roomCode),
    });

    raceHandlers.registerRaceHandlers(io, socket);
  });

  return io;
}

async function startServer() {
  await connectDB();
  const server = http.createServer(app);
  const io = createRealtimeServer(server);

  let shuttingDown = false;
  const shutdown = async (signal) => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    console.log(`Received ${signal}. Shutting down gracefully...`);

    if (typeof roomManager.clearAllTimers === 'function') {
      roomManager.clearAllTimers();
    }
    if (typeof raceHandlers.clearAllRaceTimers === 'function') {
      raceHandlers.clearAllRaceTimers();
    }

    await new Promise((resolve) => {
      io.close(() => {
        server.close(() => resolve());
      });
    });

    await disconnectDB();
    process.exit(0);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  server.listen(env.port, () => {
    console.log(`[TypeRace Server] Listening on port ${env.port} (${env.nodeEnv})`);
  });

  return { server, httpServer: server, io };
}

if (require.main === module) {
  startServer().catch((err) => {
    console.error('[TypeRace Server] Failed to start:', err?.message || err);
    process.exit(1);
  });
}

module.exports = {
  createRealtimeServer,
  createSocketServer: createRealtimeServer,
  startServer,
};
