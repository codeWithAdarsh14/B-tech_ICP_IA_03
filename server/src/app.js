const express = require('express');
const cors = require('cors');

const createApp = () => {
  const app = express();
  const clientUrl = process.env.CLIENT_URL || 'http://localhost:5173';

  app.use(
    cors({
      origin: clientUrl,
      credentials: true,
    })
  );

  app.use(express.json({ limit: '1mb' }));

  app.get('/api/v1/health', (_req, res) => {
    res.status(200).json({
      ok: true,
      status: 'healthy',
      timestamp: new Date().toISOString(),
    });
  });

  return app;
};

const app = createApp();

module.exports = app;
module.exports.createApp = createApp;
