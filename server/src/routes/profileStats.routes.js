'use strict';

const { resolveExpressRouter, sendError, UnauthorizedError } = require('../utils/member4.helpers');
const { createProfileStatsController } = require('../controllers/profileStats.controller');

/**
 * Registers profile statistics & typing heatmap routes:
 *  - GET /me
 *  - GET /me/heatmap
 *  - GET /profile/:userId
 *  - GET /profile/:userId/heatmap
 */
function createProfileStatsRouter(deps = {}) {
  const router = resolveExpressRouter(deps.express);
  const controller = deps.controller || createProfileStatsController(deps);

  const requireAuth =
    typeof deps.authMiddleware === 'function'
      ? deps.authMiddleware
      : (req, res, next) => {
          if (!req.user) {
            return sendError(res, new UnauthorizedError('Authentication required'));
          }
          return next();
        };

  if (typeof deps.optionalAuthMiddleware === 'function') {
    router.use(deps.optionalAuthMiddleware);
  }

  router.get('/me', requireAuth, controller.getMyProfileStatistics);
  router.get('/me/heatmap', requireAuth, controller.getMyTypingHeatmap);
  router.get('/me/history', requireAuth, controller.getMyRaceHistory);
  router.get('/me/races/:raceId', requireAuth, controller.getMyRaceReport);
  router.get('/me/achievements', requireAuth, controller.getMyAchievements);
  router.get('/profile/:userId', controller.getUserProfileStatistics);
  router.get('/profile/:userId/heatmap', controller.getUserTypingHeatmap);

  return router;
}

module.exports = {
  createProfileStatsRouter,
};
