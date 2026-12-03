'use strict';

const authService = require('../services/auth.service');
const { createAdminService } = require('../services/admin.service');
const { sendSuccess, asyncHandler } = require('../utils/member4.helpers');

function getRequestMeta(req) {
  return {
    ipAddress: req.ip || req.connection?.remoteAddress || null,
    userAgent: req.get('user-agent') || null,
  };
}

async function getUsers(req, res, next) {
  try {
    const result = await authService.listUsers(req.query);
    res.status(200).json({
      success: true,
      data: result,
    });
  } catch (err) {
    next(err);
  }
}

async function getUserById(req, res, next) {
  try {
    const user = await authService.getUserByIdForAdmin(req.params.userId);
    res.status(200).json({
      success: true,
      data: { user },
    });
  } catch (err) {
    next(err);
  }
}

async function banUser(req, res, next) {
  try {
    const user = await authService.banUser({
      actorId: req.user.userId,
      targetUserId: req.params.userId,
      reason: req.body.reason,
      meta: getRequestMeta(req),
    });

    res.status(200).json({
      success: true,
      message: 'User account banned successfully',
      data: { user },
    });
  } catch (err) {
    next(err);
  }
}

async function unbanUser(req, res, next) {
  try {
    const user = await authService.unbanUser({
      actorId: req.user.userId,
      targetUserId: req.params.userId,
      meta: getRequestMeta(req),
    });

    res.status(200).json({
      success: true,
      message: 'User account unbanned successfully',
      data: { user },
    });
  } catch (err) {
    next(err);
  }
}

async function updateUserStatus(req, res, next) {
  try {
    const user = await authService.updateUserStatus({
      actorId: req.user.userId,
      targetUserId: req.params.userId,
      status: req.body.status,
      reason: req.body.reason,
      meta: getRequestMeta(req),
    });

    res.status(200).json({
      success: true,
      message: `User status updated to ${req.body.status}`,
      data: { user },
    });
  } catch (err) {
    next(err);
  }
}

async function updateUserRole(req, res, next) {
  try {
    const user = await authService.updateUserRole({
      actorId: req.user.userId,
      targetUserId: req.params.userId,
      role: req.body.role,
      meta: getRequestMeta(req),
    });

    res.status(200).json({
      success: true,
      message: `User role updated to ${req.body.role}`,
      data: { user },
    });
  } catch (err) {
    next(err);
  }
}

async function getAuditLogs(req, res, next) {
  try {
    const result = await authService.listAuditLogs({
      page: Number(req.query.page) || 1,
      limit: Number(req.query.limit) || 25,
      action: req.query.action,
      targetId: req.query.targetId,
    });

    res.status(200).json({
      success: true,
      data: result,
    });
  } catch (err) {
    next(err);
  }
}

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

  const listRooms = asyncHandler(async (req, res) => {
    return sendSuccess(res, await adminService.listRooms(req.query || {}));
  });

  const listCompletedRaces = asyncHandler(async (req, res) => {
    return sendSuccess(res, await adminService.listCompletedRaces(req.query || {}));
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
    getUsers,
    getUserById,
    banUser,
    unbanUser,
    updateUserStatus,
    updateUserRole,
    getAuditLogs,
    getDashboardOverview,
    listRooms,
    listCompletedRaces,
    listFlags,
    getFlagById,
    reviewFlag,
    resolveFlag,
    dismissFlag,
  };
}

const defaultController = createAdminController();

module.exports = {
  ...defaultController,
  createAdminController,
};
