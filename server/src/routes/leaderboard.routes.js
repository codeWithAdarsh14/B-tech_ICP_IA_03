'use strict';

const { resolveExpressRouter } = require('../utils/member4.helpers');
const { createLeaderboardController } = require('../controllers/leaderboard.controller');

/**
 * Registers leaderboard routes:
 *  - GET /daily
 *  - GET /all-time
 *  - GET /:scope/rank/:userId
 */
function createLeaderboardRouter(deps = {}) {
  const router = resolveExpressRouter(deps.express);
  const controller = deps.controller || createLeaderboardController(deps);

  // Optional auth middleware attaches req.user if JWT is provided, without blocking public viewing
  if (typeof deps.optionalAuthMiddleware === 'function') {
    router.use(deps.optionalAuthMiddleware);
  }

  router.get('/daily', controller.getDailyLeaderboard);
  router.get('/all-time', controller.getAllTimeLeaderboard);
  router.get('/:scope/rank/:userId', controller.getUserRank);

  return router;
}

module.exports = {
  createLeaderboardRouter,
};
