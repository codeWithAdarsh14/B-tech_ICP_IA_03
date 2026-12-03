'use strict';

const {
  resolveModels,
  parsePagination,
  parsePositiveInt,
  validateUserIdParam,
  roundTo,
  sanitizePublicUser,
  buildPaginationMeta,
  tryRequire,
  ValidationError,
  NotFoundError,
  ConflictError,
  UnauthorizedError,
} = require('../utils/member4.helpers');
const { AUDIT_ACTIONS } = require('../constants/auth.constants');

const VALID_FLAG_STATUSES = ['pending', 'resolved', 'dismissed'];
const VALID_FLAG_SEVERITIES = ['low', 'medium', 'high', 'critical'];
const MAX_NOTE_LENGTH = 1000;

function normalizeTargetStatus({ action, status }) {
  if (action !== undefined && action !== null && String(action).trim() !== '') {
    const normalizedAction = String(action).trim().toLowerCase();
    if (normalizedAction === 'resolve') return 'resolved';
    if (normalizedAction === 'dismiss' || normalizedAction === 'reject') return 'dismissed';
    throw new ValidationError(
      'Invalid "action" parameter: expected "resolve" or "dismiss"'
    );
  }

  if (status !== undefined && status !== null && String(status).trim() !== '') {
    const normalizedStatus = String(status).trim().toLowerCase();
    if (normalizedStatus === 'resolved' || normalizedStatus === 'dismissed') {
      return normalizedStatus;
    }
    throw new ValidationError(
      'Invalid "status" parameter: expected "resolved" or "dismissed"'
    );
  }

  throw new ValidationError(
    'Review decision required: provide "action" ("resolve" | "dismiss") or "status" ("resolved" | "dismissed")'
  );
}

function sanitizeFlagRecord(doc) {
  if (!doc) return null;
  const targetUser = doc.targetUser || doc.user || null;
  const reviewer = doc.reviewer || doc.reviewedByUser || null;
  const raceResult = doc.raceResult || null;

  return {
    flagId: String(doc._id),
    userId: doc.userId !== undefined && doc.userId !== null ? String(doc.userId) : null,
    raceId: doc.raceId !== undefined && doc.raceId !== null ? String(doc.raceId) : null,
    raceResultId:
      doc.raceResultId !== undefined && doc.raceResultId !== null
        ? String(doc.raceResultId)
        : null,
    reason: doc.reason || 'unspecified',
    severity: doc.severity || 'medium',
    status: doc.status || 'pending',
    details: doc.details || doc.description || '',
    metrics: doc.metrics || null,
    targetUser: sanitizePublicUser(targetUser),
    raceSummary: raceResult
      ? {
          raceResultId: String(raceResult._id),
          wpm: roundTo(raceResult.wpm, 2),
          rawWpm: roundTo(raceResult.rawWpm !== undefined ? raceResult.rawWpm : raceResult.wpm, 2),
          accuracy: roundTo(raceResult.accuracy, 2),
          completedAt: raceResult.completedAt
            ? new Date(raceResult.completedAt).toISOString()
            : null,
        }
      : null,
    reviewedBy:
      doc.reviewedBy !== undefined && doc.reviewedBy !== null
        ? String(doc.reviewedBy)
        : null,
    reviewer: sanitizePublicUser(reviewer),
    reviewedAt: doc.reviewedAt ? new Date(doc.reviewedAt).toISOString() : null,
    resolutionNote: doc.resolutionNote || null,
    createdAt: doc.createdAt ? new Date(doc.createdAt).toISOString() : null,
    updatedAt: doc.updatedAt ? new Date(doc.updatedAt).toISOString() : null,
  };
}

function createAdminService(deps = {}) {
  function getModels() {
    const models = resolveModels(deps, ['User', 'RaceResult', 'Flag']);
    return {
      User: models.User,
      RaceResult: models.RaceResult,
      Flag: models.Flag,
      Room: deps.Room || tryRequire('../models/Room'),
      Race: deps.Race || tryRequire('../models/Race'),
      AuditLog: deps.AuditLog || (Object.keys(deps).length === 0 ? tryRequire('../models/AuditLog') : null),
      usersCollection: (models.User.collection && models.User.collection.name) || 'users',
      raceResultsCollection:
        (models.RaceResult.collection && models.RaceResult.collection.name) || 'raceresults',
    };
  }

  async function listRooms(options = {}) {
    const { Room } = getModels();
    if (!Room) throw new Error('Room model is not configured');
    const { page, limit, skip } = parsePagination(options, { defaultLimit: 20, maxLimit: 100 });
    const filter = {};
    const status = options.status ? String(options.status).trim().toLowerCase() : '';
    if (status) {
      if (!['waiting', 'countdown', 'racing', 'finished'].includes(status)) {
        throw new ValidationError('Invalid room status filter');
      }
      filter.status = status;
    }

    const search = options.search === undefined ? '' : String(options.search).trim();
    if (search.length > 100) throw new ValidationError('Room search is too long');
    if (search) {
      const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(escaped, 'i');
      filter.$or = [
        { code: regex },
        { hostId: regex },
        { 'racers.userId': regex },
        { 'racers.username': regex },
      ];
    }

    const [rooms, total] = await Promise.all([
      Room.find(filter).sort({ updatedAt: -1, createdAt: -1 }).skip(skip).limit(limit).lean(),
      Room.countDocuments(filter),
    ]);

    return {
      rooms: rooms.map((room) => ({
        roomId: String(room._id),
        code: room.code,
        hostId: String(room.hostId),
        mode: room.mode,
        status: room.status,
        maxRacers: room.maxRacers,
        racers: (room.racers || []).map((racer) => ({
          userId: String(racer.userId),
          username: racer.username,
          connected: Boolean(racer.connected),
          joinedAt: racer.joinedAt || null,
        })),
        createdAt: room.createdAt || null,
        updatedAt: room.updatedAt || null,
      })),
      pagination: buildPaginationMeta(page, limit, total),
    };
  }

  async function listCompletedRaces(options = {}) {
    const { Race } = getModels();
    if (!Race) throw new Error('Race model is not configured');
    const { page, limit, skip } = parsePagination(options, { defaultLimit: 20, maxLimit: 100 });
    const filter = { status: 'finished' };
    const search = options.search === undefined ? '' : String(options.search).trim();
    if (search.length > 100) throw new ValidationError('Race search is too long');
    if (search) {
      const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(escaped, 'i');
      const alternatives = [{ targetText: regex }];
      if (/^[a-f\d]{24}$/i.test(search)) {
        const mongoose = require('mongoose');
        const id = new mongoose.Types.ObjectId(search);
        alternatives.push({ _id: id }, { roomId: id });
      }
      filter.$or = alternatives;
    }

    const [races, total] = await Promise.all([
      Race.find(filter).sort({ endedAt: -1, createdAt: -1 }).skip(skip).limit(limit).lean(),
      Race.countDocuments(filter),
    ]);

    return {
      races: races.map((race) => ({
        raceId: String(race._id),
        roomId: race.roomId ? String(race.roomId) : null,
        status: race.status,
        targetText: race.targetText,
        startedAt: race.startedAt || null,
        endedAt: race.endedAt || null,
        durationLimitSeconds: race.durationLimitSeconds,
        results: (race.results || []).map((result) => ({
          userId: String(result.userId),
          netWpm: result.netWpm,
          grossWpm: result.grossWpm,
          accuracy: result.accuracy,
          placement: result.placement,
          isFlagged: Boolean(result.isFlagged),
          suspiciousScore: result.suspiciousScore,
        })),
        createdAt: race.createdAt || null,
      })),
      pagination: buildPaginationMeta(page, limit, total),
    };
  }

  async function getDashboardOverview(options = {}) {
    const { User, RaceResult, Flag, usersCollection } = getModels();
    const activeWindowDays = parsePositiveInt(options.activeWindowDays, 'activeWindowDays', 7, 365);
    const activityLimit = parsePositiveInt(options.activityLimit, 'activityLimit', 10, 50);

    const now = new Date();
    const last24h = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const windowStart = new Date(now.getTime() - activeWindowDays * 24 * 60 * 60 * 1000);

    const [
      totalUsers,
      bannedUsers,
      raceStatsAgg,
      active24hAgg,
      activeWindowAgg,
      flagCountsAgg,
      recentRacesAgg,
      recentFlagsAgg,
    ] = await Promise.all([
      User.countDocuments({ isDeleted: { $ne: true } }),
      User.countDocuments({ isDeleted: { $ne: true }, isBanned: true }),
      RaceResult.aggregate([
        { $match: { isDeleted: { $ne: true } } },
        {
          $addFields: {
            isCompleted: {
              $and: [
                { $ne: ['$completed', false] },
                { $or: [{ $eq: ['$status', 'completed'] }, { $not: ['$status'] }] },
              ],
            },
          },
        },
        {
          $group: {
            _id: null,
            totalRaces: { $sum: 1 },
            completedRaces: { $sum: { $cond: ['$isCompleted', 1, 0] } },
            flaggedRaces: { $sum: { $cond: [{ $eq: ['$isFlagged', true] }, 1, 0] } },
            validWpmSum: {
              $sum: {
                $cond: [
                  { $and: ['$isCompleted', { $ne: ['$isFlagged', true] }, { $ne: ['$disqualified', true] }] },
                  '$wpm',
                  0,
                ],
              },
            },
            validAccuracySum: {
              $sum: {
                $cond: [
                  { $and: ['$isCompleted', { $ne: ['$isFlagged', true] }, { $ne: ['$disqualified', true] }] },
                  '$accuracy',
                  0,
                ],
              },
            },
            validCompletedCount: {
              $sum: {
                $cond: [
                  { $and: ['$isCompleted', { $ne: ['$isFlagged', true] }, { $ne: ['$disqualified', true] }] },
                  1,
                  0,
                ],
              },
            },
          },
        },
      ]),
      RaceResult.aggregate([
        {
          $addFields: {
            effectiveDate: { $ifNull: ['$completedAt', '$createdAt'] },
          },
        },
        { $match: { isDeleted: { $ne: true }, effectiveDate: { $gte: last24h } } },
        { $group: { _id: '$userId' } },
        { $count: 'count' },
      ]),
      RaceResult.aggregate([
        {
          $addFields: {
            effectiveDate: { $ifNull: ['$completedAt', '$createdAt'] },
          },
        },
        { $match: { isDeleted: { $ne: true }, effectiveDate: { $gte: windowStart } } },
        { $group: { _id: '$userId' } },
        { $count: 'count' },
      ]),
      Flag.aggregate([
        { $match: { isDeleted: { $ne: true } } },
        {
          $group: {
            _id: '$status',
            count: { $sum: 1 },
          },
        },
      ]),
      RaceResult.aggregate([
        { $match: { isDeleted: { $ne: true } } },
        {
          $addFields: {
            effectiveDate: { $ifNull: ['$completedAt', '$createdAt'] },
          },
        },
        { $sort: { effectiveDate: -1, _id: -1 } },
        { $limit: activityLimit },
        {
          $lookup: {
            from: usersCollection,
            localField: 'userId',
            foreignField: '_id',
            as: 'user',
          },
        },
        { $unwind: { path: '$user', preserveNullAndEmptyArrays: true } },
      ]),
      Flag.aggregate([
        { $match: { isDeleted: { $ne: true } } },
        { $sort: { createdAt: -1, _id: -1 } },
        { $limit: activityLimit },
        {
          $lookup: {
            from: usersCollection,
            localField: 'userId',
            foreignField: '_id',
            as: 'targetUser',
          },
        },
        { $unwind: { path: '$targetUser', preserveNullAndEmptyArrays: true } },
        {
          $lookup: {
            from: usersCollection,
            localField: 'reviewedBy',
            foreignField: '_id',
            as: 'reviewer',
          },
        },
        { $unwind: { path: '$reviewer', preserveNullAndEmptyArrays: true } },
      ]),
    ]);

    const raceStats = raceStatsAgg && raceStatsAgg[0] ? raceStatsAgg[0] : null;
    const validCompletedCount = raceStats ? raceStats.validCompletedCount : 0;

    const flagCounts = { total: 0, pending: 0, resolved: 0, dismissed: 0 };
    for (const row of flagCountsAgg || []) {
      const key = row._id || 'pending';
      flagCounts.total += row.count;
      if (key === 'pending' || key === 'resolved' || key === 'dismissed') {
        flagCounts[key] += row.count;
      }
    }

    return {
      overview: {
        users: {
          totalUsers,
          activeUsers24h: active24hAgg && active24hAgg[0] ? active24hAgg[0].count : 0,
          activeUsersWindow: activeWindowAgg && activeWindowAgg[0] ? activeWindowAgg[0].count : 0,
          activeWindowDays,
          bannedUsers,
        },
        races: {
          totalRaces: raceStats ? raceStats.totalRaces : 0,
          completedRaces: raceStats ? raceStats.completedRaces : 0,
          flaggedRaces: raceStats ? raceStats.flaggedRaces : 0,
          averagePlatformWpm:
            validCompletedCount > 0 ? roundTo(raceStats.validWpmSum / validCompletedCount, 2) : 0,
          averagePlatformAccuracy:
            validCompletedCount > 0
              ? roundTo(raceStats.validAccuracySum / validCompletedCount, 2)
              : 0,
        },
        flags: flagCounts,
      },
      recentActivity: {
        recentRaces: (recentRacesAgg || []).map((race) => ({
          raceResultId: String(race._id),
          raceId: race.raceId ? String(race.raceId) : null,
          user: sanitizePublicUser(race.user),
          wpm: roundTo(race.wpm, 2),
          accuracy: roundTo(race.accuracy, 2),
          status: race.status || (race.completed === false ? 'abandoned' : 'completed'),
          isFlagged: race.isFlagged === true,
          timestamp: race.effectiveDate ? new Date(race.effectiveDate).toISOString() : null,
        })),
        recentFlags: (recentFlagsAgg || []).map(sanitizeFlagRecord),
      },
      generatedAt: now.toISOString(),
    };
  }

  async function listFlags(options = {}) {
    const { Flag, usersCollection, raceResultsCollection } = getModels();
    const pagination = parsePagination({ page: options.page, limit: options.limit });

    const match = { isDeleted: { $ne: true } };

    if (options.status !== undefined && options.status !== null && String(options.status).trim() !== '') {
      const normalizedStatus = String(options.status).trim().toLowerCase();
      if (!VALID_FLAG_STATUSES.includes(normalizedStatus)) {
        throw new ValidationError(
          `Invalid "status" filter: expected one of ${VALID_FLAG_STATUSES.join(', ')}`
        );
      }
      match.status = normalizedStatus;
    }

    if (options.severity !== undefined && options.severity !== null && String(options.severity).trim() !== '') {
      const normalizedSeverity = String(options.severity).trim().toLowerCase();
      if (!VALID_FLAG_SEVERITIES.includes(normalizedSeverity)) {
        throw new ValidationError(
          `Invalid "severity" filter: expected one of ${VALID_FLAG_SEVERITIES.join(', ')}`
        );
      }
      match.severity = normalizedSeverity;
    }

    if (options.reason !== undefined && options.reason !== null && String(options.reason).trim() !== '') {
      match.reason = String(options.reason).trim();
    }

    const [facetResult] = await Flag.aggregate([
      { $match: match },
      { $sort: { createdAt: -1, _id: -1 } },
      {
        $facet: {
          metadata: [{ $count: 'total' }],
          items: [
            { $skip: pagination.skip },
            { $limit: pagination.limit },
            {
              $lookup: {
                from: usersCollection,
                localField: 'userId',
                foreignField: '_id',
                as: 'targetUser',
              },
            },
            { $unwind: { path: '$targetUser', preserveNullAndEmptyArrays: true } },
            {
              $lookup: {
                from: usersCollection,
                localField: 'reviewedBy',
                foreignField: '_id',
                as: 'reviewer',
              },
            },
            { $unwind: { path: '$reviewer', preserveNullAndEmptyArrays: true } },
            {
              $lookup: {
                from: raceResultsCollection,
                localField: 'raceResultId',
                foreignField: '_id',
                as: 'raceResult',
              },
            },
            { $unwind: { path: '$raceResult', preserveNullAndEmptyArrays: true } },
          ],
        },
      },
    ]);

    const total =
      facetResult && facetResult.metadata && facetResult.metadata[0]
        ? facetResult.metadata[0].total
        : 0;
    const rawItems = (facetResult && facetResult.items) || [];

    return {
      flags: rawItems.map(sanitizeFlagRecord),
      pagination: buildPaginationMeta(pagination.page, pagination.limit, total),
    };
  }

  async function getFlagById({ flagId }) {
    const validatedId = validateUserIdParam(flagId, 'flagId');
    const { Flag, usersCollection, raceResultsCollection } = getModels();

    const rows = await Flag.aggregate([
      {
        $match: {
          isDeleted: { $ne: true },
          $expr: { $eq: [{ $toString: '$_id' }, validatedId] },
        },
      },
      { $limit: 1 },
      {
        $lookup: {
          from: usersCollection,
          localField: 'userId',
          foreignField: '_id',
          as: 'targetUser',
        },
      },
      { $unwind: { path: '$targetUser', preserveNullAndEmptyArrays: true } },
      {
        $lookup: {
          from: usersCollection,
          localField: 'reviewedBy',
          foreignField: '_id',
          as: 'reviewer',
        },
      },
      { $unwind: { path: '$reviewer', preserveNullAndEmptyArrays: true } },
      {
        $lookup: {
          from: raceResultsCollection,
          localField: 'raceResultId',
          foreignField: '_id',
          as: 'raceResult',
        },
      },
      { $unwind: { path: '$raceResult', preserveNullAndEmptyArrays: true } },
    ]);

    if (!rows || rows.length === 0) {
      throw new NotFoundError('Flag record not found');
    }

    return sanitizeFlagRecord(rows[0]);
  }

  async function reviewFlag({ flagId, action, status, resolutionNote, reviewer }) {
    if (!reviewer || (!reviewer._id && !reviewer.id && !reviewer.userId)) {
      throw new UnauthorizedError('Authenticated administrator required to review flags');
    }
    const reviewerId = reviewer._id || reviewer.id || reviewer.userId;
    const validatedFlagId = validateUserIdParam(flagId, 'flagId');
    const nextStatus = normalizeTargetStatus({ action, status });

    let sanitizedNote = null;
    if (resolutionNote !== undefined && resolutionNote !== null) {
      if (typeof resolutionNote !== 'string') {
        throw new ValidationError('Invalid "resolutionNote": must be a string');
      }
      const trimmed = resolutionNote.trim();
      if (trimmed.length > MAX_NOTE_LENGTH) {
        throw new ValidationError(
          `"resolutionNote" cannot exceed ${MAX_NOTE_LENGTH} characters`
        );
      }
      sanitizedNote = trimmed || null;
    }

    const { Flag, AuditLog } = getModels();
    const existing = await Flag.findOne({ _id: validatedFlagId, isDeleted: { $ne: true } });
    if (!existing) {
      throw new NotFoundError('Flag record not found');
    }

    if (existing.status && existing.status !== 'pending') {
      throw new ConflictError(
        `Flag has already been reviewed with status "${existing.status}"`
      );
    }

    const reviewedAt = new Date();
    // Important: never delete user data or race records during flag review; update only the flag record.
    await Flag.updateOne(
      { _id: existing._id },
      {
        $set: {
          status: nextStatus,
          reviewedBy: reviewerId,
          reviewedAt,
          resolutionNote: sanitizedNote,
          updatedAt: reviewedAt,
        },
      }
    );

    if (AuditLog && typeof AuditLog.create === 'function') {
      await AuditLog.create({
        actorId: reviewerId,
        action: AUDIT_ACTIONS.FLAG_REVIEWED,
        targetType: 'FLAG',
        targetId: String(existing._id),
        details: { status: nextStatus },
      });
    }

    return getFlagById({ flagId: String(existing._id) });
  }

  return {
    getDashboardOverview,
    listRooms,
    listCompletedRaces,
    listFlags,
    getFlagById,
    reviewFlag,
  };
}

function resolveAuthMiddlewares(deps = {}) {
  const authMiddleware =
    deps.authMiddleware ||
    tryRequire('../middlewares/auth.middleware') ||
    tryRequire('../middlewares/auth');

  const adminMiddleware =
    deps.adminMiddleware ||
    tryRequire('../middlewares/admin.middleware') ||
    tryRequire('../middlewares/admin');

  return {
    authMiddleware:
      typeof authMiddleware === 'function'
        ? authMiddleware
        : authMiddleware && (authMiddleware.authenticate || authMiddleware.requireAuth || authMiddleware.protect),
    adminMiddleware:
      typeof adminMiddleware === 'function'
        ? adminMiddleware
        : adminMiddleware && (adminMiddleware.requireAdmin || adminMiddleware.isAdmin),
  };
}

const defaultService = createAdminService();

module.exports = {
  VALID_FLAG_STATUSES,
  VALID_FLAG_SEVERITIES,
  createAdminService,
  resolveAuthMiddlewares,
  getDashboardOverview: (...args) => defaultService.getDashboardOverview(...args),
  listRooms: (...args) => defaultService.listRooms(...args),
  listCompletedRaces: (...args) => defaultService.listCompletedRaces(...args),
  listFlags: (...args) => defaultService.listFlags(...args),
  getFlagById: (...args) => defaultService.getFlagById(...args),
  reviewFlag: (...args) => defaultService.reviewFlag(...args),
};
