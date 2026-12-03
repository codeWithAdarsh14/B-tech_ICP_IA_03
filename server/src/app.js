const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const env = require('./config/env');
const { getDBHealth } = require('./config/db');
const authMiddleware = require('./middlewares/auth.middleware');
const { createAuthRouter } = require('./routes/auth.routes');
const adminRoutes = require('./routes/admin.routes');
const { createLeaderboardRouter } = require('./routes/leaderboard.routes');
const { createProfileStatsRouter } = require('./routes/profileStats.routes');
const { notFoundHandler, errorHandler } = require('./middlewares/error.middleware');

function createApp(options = {}) {
  const app = express();

  app.disable('x-powered-by');
  if (process.env.TRUST_PROXY === 'true') {
    app.set('trust proxy', 1);
  }

  app.use(helmet());
  app.use(
    cors({
      origin: env.corsOriginValidator,
      credentials: true,
    })
  );

  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: false, limit: '1mb' }));
  app.use(cookieParser());

  app.get('/api/v1/health', (_req, res) => {
    const db = getDBHealth();
    const isHealthy = db.connected;
    res.status(isHealthy ? 200 : 503).json({
      success: isHealthy,
      ok: isHealthy,
      service: 'typerace-server',
      status: isHealthy ? 'healthy' : 'degraded',
      database: db,
      timestamp: new Date().toISOString(),
    });
  });

  // Authentication & RBAC routes
  app.use('/api/v1/auth', createAuthRouter(options.rateLimitOverrides));

  // Admin routes (both /api/v1/admin and /api/admin aliases for client compatibility)
  app.use('/api/v1/admin', adminRoutes);
  app.use('/api/admin', adminRoutes);

  // Leaderboards & Profile Statistics (Member 4) wired with shared Member 3 auth middlewares
  const leaderboardRouter = createLeaderboardRouter({
    express,
    optionalAuthMiddleware: authMiddleware.optionalAuthMiddleware,
  });
  const profileStatsRouter = createProfileStatsRouter({
    express,
    optionalAuthMiddleware: authMiddleware.optionalAuthMiddleware,
    authMiddleware,
  });

  app.use('/api/v1/leaderboards', leaderboardRouter);
  app.use('/api/leaderboards', leaderboardRouter);
  app.use('/api/v1/stats', profileStatsRouter);
  app.use('/api/stats', profileStatsRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

const app = createApp();
app.createApp = createApp;

module.exports = app;
