'use strict';

const { createLeaderboardService } = require('../services/leaderboard.service');
const { sendSuccess, asyncHandler, ValidationError } = require('../utils/member4.helpers');

function createLeaderboardController(deps = {}) {
  const leaderboardService = deps.leaderboardService || createLeaderboardService(deps);

  function extractUserId(req) {
    if (req.query && req.query.userId) {
      return req.query.userId;
    }
    if (req.user) {
      return req.user._id || req.user.id || req.user.userId || null;
    }
    return null;
  }

  const getDailyLeaderboard = asyncHandler(async (req, res) => {
    const { date, page, limit, search } = req.query || {};
    const userId = extractUserId(req);

    const data = await leaderboardService.getDailyLeaderboard({
      date,
      page,
      limit,
      userId,
      search,
    });

    return sendSuccess(res, data);
  });

  const getAllTimeLeaderboard = asyncHandler(async (req, res) => {
    const { page, limit, search } = req.query || {};
    const userId = extractUserId(req);

    const data = await leaderboardService.getAllTimeLeaderboard({
      page,
      limit,
      userId,
      search,
    });

    return sendSuccess(res, data);
  });

  const getUserRank = asyncHandler(async (req, res) => {
    const scope = (req.params && req.params.scope) || 'all-time';
    if (scope !== 'daily' && scope !== 'all-time') {
      throw new ValidationError('Invalid leaderboard scope: expected "daily" or "all-time"');
    }
    const userId = (req.params && req.params.userId) || extractUserId(req);
    const date = req.query ? req.query.date : undefined;

    const entry = await leaderboardService.getUserRank({ scope, date, userId });
    return sendSuccess(res, {
      scope,
      date: scope === 'daily' ? (date || new Date().toISOString().slice(0, 10)) : null,
      entry,
    });
  });

  return {
    getDailyLeaderboard,
    getAllTimeLeaderboard,
    getUserRank,
  };
}

module.exports = {
  createLeaderboardController,
};
