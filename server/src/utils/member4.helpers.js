'use strict';

/**
 * Shared utilities for Member 4 backend modules (leaderboards, profile stats,
 * typing heatmap, admin dashboard, and flag review).
 *
 * Kept isolated under member4.helpers.js to avoid modifying files owned by
 * other team members.
 */

const DEFAULT_SPEED_CEILING_WPM = 220;
const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

class AppError extends Error {
  constructor(message, statusCode = 500, code = 'INTERNAL_ERROR', details = undefined) {
    super(message);
    this.name = this.constructor.name;
    this.statusCode = statusCode;
    this.code = code;
    if (details !== undefined) {
      this.details = details;
    }
  }
}

class ValidationError extends AppError {
  constructor(message, details = undefined) {
    super(message, 400, 'VALIDATION_ERROR', details);
  }
}

class UnauthorizedError extends AppError {
  constructor(message = 'Authentication required') {
    super(message, 401, 'UNAUTHORIZED');
  }
}

class ForbiddenError extends AppError {
  constructor(message = 'Forbidden: admin privileges required') {
    super(message, 403, 'FORBIDDEN');
  }
}

class NotFoundError extends AppError {
  constructor(message = 'Resource not found') {
    super(message, 404, 'NOT_FOUND');
  }
}

class ConflictError extends AppError {
  constructor(message = 'Conflict with current resource state') {
    super(message, 409, 'CONFLICT');
  }
}

function getSpeedCeilingWpm(override) {
  if (Number.isFinite(override) && override > 0) {
    return override;
  }
  const parsed = Number(process.env.SPEED_CEILING_WPM);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_SPEED_CEILING_WPM;
}

function tryRequire(modulePath) {
  try {
    return require(modulePath);
  } catch (err) {
    if (err && err.code === 'MODULE_NOT_FOUND') {
      return null;
    }
    throw err;
  }
}

function normalizeExportedModel(mod, candidateNames) {
  if (!mod) return null;
  if (typeof mod.find === 'function' || typeof mod.aggregate === 'function') {
    return mod;
  }
  for (const name of candidateNames) {
    if (mod[name] && (typeof mod[name].find === 'function' || typeof mod[name].aggregate === 'function')) {
      return mod[name];
    }
  }
  return null;
}

/**
 * Resolves Mongoose models either from explicit dependency injection, registered
 * mongoose.models, or ../models/* modules when present.
 */
function resolveModels(overrides = {}, requiredKeys = []) {
  const mongoose = tryRequire('mongoose');
  const registered = (mongoose && mongoose.models) || {};

  const resolved = {
    User:
      overrides.User ||
      registered.User ||
      normalizeExportedModel(tryRequire('../models/User'), ['User']) ||
      normalizeExportedModel(tryRequire('../models/user.model'), ['User']),
    RaceResult:
      overrides.RaceResult ||
      registered.RaceResult ||
      registered.RaceHistory ||
      normalizeExportedModel(tryRequire('../models/RaceResult'), ['RaceResult', 'RaceHistory']) ||
      normalizeExportedModel(tryRequire('../models/raceResult.model'), ['RaceResult']) ||
      registered.Race ||
      normalizeExportedModel(tryRequire('../models/Race'), ['Race']),
    Race:
      overrides.Race ||
      registered.Race ||
      normalizeExportedModel(tryRequire('../models/Race'), ['Race']) ||
      normalizeExportedModel(tryRequire('../models/race.model'), ['Race']),
    Flag:
      overrides.Flag ||
      registered.Flag ||
      registered.Report ||
      normalizeExportedModel(tryRequire('../models/Flag'), ['Flag', 'Report']) ||
      normalizeExportedModel(tryRequire('../models/flag.model'), ['Flag']) ||
      normalizeExportedModel(tryRequire('../models/Report'), ['Report']),
    Prompt:
      overrides.Prompt ||
      registered.Prompt ||
      normalizeExportedModel(tryRequire('../models/Prompt'), ['Prompt']) ||
      normalizeExportedModel(tryRequire('../models/prompt.model'), ['Prompt']),
  };

  for (const key of requiredKeys) {
    if (!resolved[key]) {
      throw new AppError(
        `Database model "${key}" is not configured or registered`,
        500,
        'MODEL_NOT_CONFIGURED'
      );
    }
  }

  return resolved;
}

function resolveExpressRouter(expressOverride) {
  if (expressOverride && typeof expressOverride.Router === 'function') {
    return expressOverride.Router();
  }
  const expressMod = tryRequire('express');
  if (!expressMod || typeof expressMod.Router !== 'function') {
    throw new AppError(
      'Express is not installed; pass an Express instance to router factory',
      500,
      'EXPRESS_NOT_CONFIGURED'
    );
  }
  return expressMod.Router();
}

function parsePositiveInt(raw, fieldName, fallback, maxAllowed) {
  if (raw === undefined || raw === null || raw === '') {
    return fallback;
  }
  const str = String(raw).trim();
  if (!/^\d+$/.test(str)) {
    throw new ValidationError(`Invalid "${fieldName}" parameter: must be a positive integer`);
  }
  const value = Number(str);
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new ValidationError(`Invalid "${fieldName}" parameter: must be >= 1`);
  }
  if (maxAllowed !== undefined && value > maxAllowed) {
    throw new ValidationError(`Invalid "${fieldName}" parameter: must be <= ${maxAllowed}`);
  }
  return value;
}

function parsePagination(query = {}, options = {}) {
  const defaultPage = options.defaultPage || DEFAULT_PAGE;
  const defaultLimit = options.defaultLimit || DEFAULT_LIMIT;
  const maxLimit = options.maxLimit || MAX_LIMIT;

  const page = parsePositiveInt(query.page, 'page', defaultPage);
  const limit = parsePositiveInt(query.limit, 'limit', defaultLimit, maxLimit);
  const skip = (page - 1) * limit;

  return { page, limit, skip };
}

function parseUtcDateString(dateStr, fieldName = 'date') {
  if (typeof dateStr !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr.trim())) {
    throw new ValidationError(`Invalid "${fieldName}" format: expected YYYY-MM-DD`);
  }
  const trimmed = dateStr.trim();
  const [year, month, day] = trimmed.split('-').map(Number);
  const utcDate = new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0));
  if (
    Number.isNaN(utcDate.getTime()) ||
    utcDate.getUTCFullYear() !== year ||
    utcDate.getUTCMonth() !== month - 1 ||
    utcDate.getUTCDate() !== day
  ) {
    throw new ValidationError(`Invalid "${fieldName}": "${trimmed}" is not a valid calendar date`);
  }
  return utcDate;
}

function formatUtcDate(date) {
  return date.toISOString().slice(0, 10);
}

function getUtcDayBounds(dateStr) {
  const start = dateStr ? parseUtcDateString(dateStr, 'date') : (() => {
    const now = new Date();
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0));
  })();
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  return {
    start,
    end,
    dateKey: formatUtcDate(start),
  };
}

function validateUserIdParam(userId, fieldName = 'userId') {
  if (typeof userId !== 'string' || userId.trim().length === 0) {
    throw new ValidationError(`Invalid "${fieldName}" parameter`);
  }
  const trimmed = userId.trim();
  // Accept standard Mongo ObjectIds (24 hex) or alphanumeric/UUID/slug IDs, rejecting control chars or paths
  if (!/^[a-zA-Z0-9_-]{2,64}$/.test(trimmed)) {
    throw new ValidationError(`Invalid "${fieldName}" format`);
  }
  return trimmed;
}

function roundTo(value, decimals = 2) {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function sanitizePublicUser(user) {
  if (!user) return null;
  const id = user._id !== undefined ? String(user._id) : user.id !== undefined ? String(user.id) : null;
  return {
    userId: id,
    username: user.username || 'unknown',
    displayName: user.displayName || user.username || 'Unknown Racer',
    avatarUrl: user.avatarUrl || null,
  };
}

function isUserVisibleOnLeaderboard(user) {
  if (!user) return false;
  if (user.isDeleted === true || user.isBanned === true || user.isActive === false) return false;
  if (user.isProfilePublic === false) return false;
  if (user.privacy && user.privacy.showOnLeaderboard === false) return false;
  return true;
}

function buildPaginationMeta(page, limit, total) {
  const totalPages = total === 0 ? 0 : Math.ceil(total / limit);
  return {
    page,
    limit,
    total,
    totalPages,
    hasNextPage: page < totalPages,
    hasPrevPage: page > 1 && totalPages > 0,
  };
}

function sendSuccess(res, data, statusCode = 200, meta = undefined) {
  const payload = { success: true, data };
  if (meta !== undefined) {
    payload.meta = meta;
  }
  return res.status(statusCode).json(payload);
}

function sendError(res, err) {
  if (err instanceof AppError) {
    const body = {
      success: false,
      error: {
        code: err.code,
        message: err.message,
      },
    };
    if (err.details !== undefined) {
      body.error.details = err.details;
    }
    return res.status(err.statusCode).json(body);
  }

  // Handle Mongoose CastError / ValidationError cleanly without leaking internals
  if (err && err.name === 'CastError') {
    return res.status(400).json({
      success: false,
      error: {
        code: 'INVALID_ID',
        message: `Invalid identifier for "${err.path || 'id'}"`,
      },
    });
  }

  return res.status(500).json({
    success: false,
    error: {
      code: 'INTERNAL_ERROR',
      message: 'An unexpected error occurred',
    },
  });
}

function asyncHandler(fn) {
  return async function wrappedHandler(req, res, next) {
    try {
      await fn(req, res, next);
    } catch (err) {
      if (typeof next === 'function' && res && res.headersSent) {
        return next(err);
      }
      if (res && typeof res.status === 'function' && typeof res.json === 'function') {
        return sendError(res, err);
      }
      if (typeof next === 'function') {
        return next(err);
      }
      throw err;
    }
  };
}

module.exports = {
  DEFAULT_SPEED_CEILING_WPM,
  DEFAULT_PAGE,
  DEFAULT_LIMIT,
  MAX_LIMIT,
  AppError,
  ValidationError,
  UnauthorizedError,
  ForbiddenError,
  NotFoundError,
  ConflictError,
  getSpeedCeilingWpm,
  tryRequire,
  resolveModels,
  resolveExpressRouter,
  parsePositiveInt,
  parsePagination,
  parseUtcDateString,
  formatUtcDate,
  getUtcDayBounds,
  validateUserIdParam,
  roundTo,
  sanitizePublicUser,
  isUserVisibleOnLeaderboard,
  buildPaginationMeta,
  sendSuccess,
  sendError,
  asyncHandler,
};
