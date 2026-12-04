'use strict';

const { createProfileStatsService } = require('../services/profileStats.service');
const { sendSuccess, asyncHandler, UnauthorizedError } = require('../utils/member4.helpers');

function createProfileStatsController(deps = {}) {
  const profileStatsService = deps.profileStatsService || createProfileStatsService(deps);

  function resolveAuthenticatedUserId(req) {
    if (!req.user) {
      throw new UnauthorizedError('Authentication required');
    }
    const id = req.user._id || req.user.id || req.user.userId;
    if (!id) {
      throw new UnauthorizedError('Authenticated user identifier missing');
    }
    return String(id);
  }

  const getMyProfileStatistics = asyncHandler(async (req, res) => {
    const userId = resolveAuthenticatedUserId(req);
    const data = await profileStatsService.getProfileStatistics({
      userId,
      requester: req.user,
    });
    return sendSuccess(res, data);
  });

  const getUserProfileStatistics = asyncHandler(async (req, res) => {
    const userId = req.params && req.params.userId;
    const data = await profileStatsService.getProfileStatistics({
      userId,
      requester: req.user || null,
    });
    return sendSuccess(res, data);
  });

  const getMyTypingHeatmap = asyncHandler(async (req, res) => {
    const userId = resolveAuthenticatedUserId(req);
    const { startDate, endDate, days, timezone } = req.query || {};
    const data = await profileStatsService.getTypingHeatmap({
      userId,
      requester: req.user,
      startDate,
      endDate,
      days,
      timezone,
    });
    return sendSuccess(res, data);
  });

  const getUserTypingHeatmap = asyncHandler(async (req, res) => {
    const userId = req.params && req.params.userId;
    const { startDate, endDate, days, timezone } = req.query || {};
    const data = await profileStatsService.getTypingHeatmap({
      userId,
      requester: req.user || null,
      startDate,
      endDate,
      days,
      timezone,
    });
    return sendSuccess(res, data);
  });

  const getMyRaceHistory = asyncHandler(async (req, res) => {
    const data = await profileStatsService.getRaceHistory({
      userId: resolveAuthenticatedUserId(req), requester: req.user,
      page: req.query?.page, limit: req.query?.limit,
    });
    return sendSuccess(res, data);
  });

  const getMyRaceReport = asyncHandler(async (req, res) => {
    const data = await profileStatsService.getRaceReport({
      userId: resolveAuthenticatedUserId(req), requester: req.user, raceId: req.params?.raceId,
    });
    return sendSuccess(res, data);
  });

  const getMyAchievements = asyncHandler(async (req, res) => {
    const data = await profileStatsService.getAchievements({
      userId: resolveAuthenticatedUserId(req), requester: req.user,
    });
    return sendSuccess(res, { achievements: data });
  });

  return {
    getMyProfileStatistics,
    getUserProfileStatistics,
    getMyTypingHeatmap,
    getUserTypingHeatmap,
    getMyRaceHistory,
    getMyRaceReport,
    getMyAchievements,
  };
}

module.exports = {
  createProfileStatsController,
};
