'use strict';

const { createAdminService } = require('../services/admin.service');
const { sendSuccess, asyncHandler } = require('../utils/member4.helpers');

function createAdminController(deps = {}) {
  const adminService = deps.adminService || createAdminService(deps);

  const getDashboardOverview = asyncHandler(async (req, res) => {
    const { activeWindowDays, activityLimit } = req.query || {};
    const data = await adminService.getDashboardOverview({
      activeWindowDays,
      activityLimit,
    });
    return sendSuccess(res, data);
  });

  const listFlags = asyncHandler(async (req, res) => {
    const { status, severity, reason, page, limit } = req.query || {};
    const data = await adminService.listFlags({
      status,
      severity,
      reason,
      page,
      limit,
    });
    return sendSuccess(res, data);
  });

  const getFlagById = asyncHandler(async (req, res) => {
    const flagId = req.params && req.params.flagId;
    const flag = await adminService.getFlagById({ flagId });
    return sendSuccess(res, { flag });
  });

  const reviewFlag = asyncHandler(async (req, res) => {
    const flagId = req.params && req.params.flagId;
    const { action, status, resolutionNote } = req.body || {};
    const flag = await adminService.reviewFlag({
      flagId,
      action,
      status,
      resolutionNote,
      reviewer: req.user,
    });
    return sendSuccess(res, { flag });
  });

  const resolveFlag = asyncHandler(async (req, res) => {
    const flagId = req.params && req.params.flagId;
    const { resolutionNote } = req.body || {};
    const flag = await adminService.reviewFlag({
      flagId,
      action: 'resolve',
      resolutionNote,
      reviewer: req.user,
    });
    return sendSuccess(res, { flag });
  });

  const dismissFlag = asyncHandler(async (req, res) => {
    const flagId = req.params && req.params.flagId;
    const { resolutionNote } = req.body || {};
    const flag = await adminService.reviewFlag({
      flagId,
      action: 'dismiss',
      resolutionNote,
      reviewer: req.user,
    });
    return sendSuccess(res, { flag });
  });

  return {
    getDashboardOverview,
    listFlags,
    getFlagById,
    reviewFlag,
    resolveFlag,
    dismissFlag,
  };
}

module.exports = {
  createAdminController,
};
