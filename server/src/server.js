require('dotenv').config();

const http = require('http');
const mongoose = require('mongoose');
const { Server } = require('socket.io');

const app = require('./app');
const roomManager = require('./services/room.manager');
const { registerRoomHandlers } = require('./realtime/rooms.handlers');
const raceHandlers = require('./realtime/race.handlers');

const PORT = Number(process.env.PORT) || 5000;
const CLIENT_URL = process.env.CLIENT_URL || 'http://localhost:5173';
const MONGO_URI = process.env.MONGO_URI;

const createSocketServer = (httpServer) => {
  const io = new Server(httpServer, {
    cors: {
      origin: CLIENT_URL,
      methods: ['GET', 'POST'],
      credentials: true,
    },
  });

  // Member 3's Socket.IO authentication middleware should be registered via io.use(...)
  // before connection handlers so socket.user is populated on every socket.

  io.on('connection', (socket) => {
    registerRoomHandlers(io, socket, {
      onMatchmakingReady: async (roomState, meta = {}) => {
        if (!roomState || meta.error) {
          return;
        }
        await raceHandlers.startRaceForRoom(io, roomState);
      },
    });

    raceHandlers.registerRaceHandlers(io, socket);
  });

  return io;
};

const startServer = async () => {
  if (!MONGO_URI) {
    console.error('MONGO_URI environment variable is required.');
    process.exit(1);
  }

  await mongoose.connect(MONGO_URI);

  const server = http.createServer(app);
  const io = createSocketServer(server);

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

    await mongoose.connection.close();
    process.exit(0);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  server.listen(PORT, () => {
    console.log(`TypeRace server listening on port ${PORT}`);
  });

  return { server, io };
};

if (require.main === module) {
  startServer().catch((err) => {
    console.error('Failed to start TypeRace server:', err);
    process.exit(1);
  });
}

module.exports = {
  createSocketServer,
  startServer,
};
