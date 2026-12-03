const http = require('http');
const { Server } = require('socket.io');
const env = require('./config/env');
const { connectDB, disconnectDB } = require('./config/db');
const app = require('./app');
const { socketAuthMiddleware } = require('./middlewares/auth.middleware');

function createRealtimeServer(httpServer) {
  const io = new Server(httpServer, {
    cors: {
      origin: env.allowedOrigins,
      credentials: true,
    },
  });

  // Shared authentication middleware for all Socket.IO connections
  io.use(socketAuthMiddleware);

  io.on('connection', (socket) => {
    // Team members attach room/race handlers here; socket.user is already verified
    socket.emit('auth:verified', {
      userId: socket.user.userId,
      username: socket.user.username,
      role: socket.user.role,
      isGuest: socket.user.isGuest,
    });
  });

  return io;
}

async function startServer() {
  await connectDB();
  const httpServer = http.createServer(app);
  const io = createRealtimeServer(httpServer);

  httpServer.listen(env.port, () => {
    console.log(`[TypeRace Server] Listening on port ${env.port} (${env.nodeEnv})`);
  });

  const shutdown = async () => {
    io.close();
    httpServer.close(async () => {
      await disconnectDB();
      process.exit(0);
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  return { httpServer, io };
}

if (require.main === module) {
  startServer().catch((err) => {
    console.error('[TypeRace Server] Failed to start:', err.message);
    process.exit(1);
  });
}

module.exports = {
  createRealtimeServer,
  startServer,
};
