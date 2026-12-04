'use strict';

const {
  resolveModels,
  parsePagination,
  getUtcDayBounds,
  getSpeedCeilingWpm,
  roundTo,
  sanitizePublicUser,
  buildPaginationMeta,
  validateUserIdParam,
} = require('../utils/member4.helpers');

/**
 * Builds the MongoDB aggregation pipeline stages shared by daily and all-time
 * leaderboards up to the final sorted user-entry stream.
 */
function buildBaseLeaderboardPipeline({ usersCollection, start, end, speedCeilingWpm }) {
  const raceMatch = {
    wpm: { $gte: 0, $lte: speedCeilingWpm },
    isFlagged: { $ne: true },
    disqualified: { $ne: true },
    completed: { $ne: false },
    $or: [{ status: 'completed' }, { status: { $exists: false } }],
  };

  const pipeline = [
    {
      $addFields: {
        effectiveDate: { $ifNull: ['$completedAt', '$createdAt'] },
      },
    },
  ];

  if (start && end) {
    raceMatch.effectiveDate = { $gte: start, $lt: end };
  }

  pipeline.push(
    { $match: raceMatch },
    {
      $sort: {
        wpm: -1,
        accuracy: -1,
        rawWpm: -1,
        effectiveDate: 1,
        _id: 1,
      },
    },
    {
      $group: {
        _id: '$userId',
        bestWpm: { $first: '$wpm' },
        bestAccuracy: { $first: '$accuracy' },
        highestAccuracy: { $max: '$accuracy' },
        highestAccuracy: { $max: '$accuracy' },
        bestRawWpm: { $first: { $ifNull: ['$rawWpm', '$wpm'] } },
        achievedAt: { $first: '$effectiveDate' },
        racesCompleted: { $sum: 1 },
        averageWpm: { $avg: '$wpm' },
        averageAccuracy: { $avg: '$accuracy' },
        totalWins: { $sum: { $cond: [{ $eq: ['$placement', 1] }, 1, 0] } },
        totalScore: { $sum: { $ifNull: ['$score', 0] } },
      },
    },
    {
      $lookup: {
        from: usersCollection,
        localField: '_id',
        foreignField: '_id',
        as: 'user',
      },
    },
    { $unwind: '$user' },
    {
      $match: {
        'user.isDeleted': { $ne: true },
        'user.isBanned': { $ne: true },
        'user.isActive': { $ne: false },
        'user.isProfilePublic': { $ne: false },
        'user.privacy.showOnLeaderboard': { $ne: false },
      },
    },
    {
      $sort: {
        bestWpm: -1,
        bestAccuracy: -1,
        bestRawWpm: -1,
        achievedAt: 1,
        _id: 1,
      },
    }
  );

  return pipeline;
}

function formatLeaderboardEntry(doc, rank) {
  const publicUser = sanitizePublicUser(doc.user) || {
    userId: String(doc._id),
    username: 'unknown',
    displayName: 'Unknown Racer',
    avatarUrl: null,
  };

  return {
    rank,
    user: publicUser,
    bestWpm: roundTo(doc.bestWpm, 2),
    bestAccuracy: roundTo(doc.bestAccuracy, 2),
    highestAccuracy: roundTo(doc.highestAccuracy ?? doc.bestAccuracy, 2),
    highestAccuracy: roundTo(doc.highestAccuracy ?? doc.bestAccuracy, 2),
    bestRawWpm: roundTo(doc.bestRawWpm, 2),
    averageWpm: roundTo(doc.averageWpm, 2),
    averageAccuracy: roundTo(doc.averageAccuracy, 2),
    racesCompleted: doc.racesCompleted || 0,
    totalRaces: doc.racesCompleted || 0,
    totalWins: doc.totalWins || 0,
    totalScore: doc.totalScore || 0,
    achievedAt: doc.achievedAt ? new Date(doc.achievedAt).toISOString() : null,
  };
}

/**
 * Computes a single user's rank on a given leaderboard scope without scanning
 * or transferring full user documents into application memory.
 */
async function computeUserRank({ RaceResult, usersCollection, userId, start, end, speedCeilingWpm }) {
  const validatedUserId = validateUserIdParam(String(userId), 'userId');
  const basePipeline = buildBaseLeaderboardPipeline({
    usersCollection,
    start,
    end,
    speedCeilingWpm,
  });

  // Fetch only the target user's aggregated row first
  const userRows = await RaceResult.aggregate([
    ...basePipeline,
    { $match: { $expr: { $eq: [{ $toString: '$_id' }, validatedUserId] } } },
    { $limit: 1 },
  ]);

  if (!userRows || userRows.length === 0) {
    return null;
  }

  const target = userRows[0];
  const aheadResult = await RaceResult.aggregate([
    ...basePipeline,
    {
      $match: {
        $or: [
          { bestWpm: { $gt: target.bestWpm } },
          { bestWpm: target.bestWpm, bestAccuracy: { $gt: target.bestAccuracy } },
          {
            bestWpm: target.bestWpm,
            bestAccuracy: target.bestAccuracy,
            bestRawWpm: { $gt: target.bestRawWpm },
          },
          {
            bestWpm: target.bestWpm,
            bestAccuracy: target.bestAccuracy,
            bestRawWpm: target.bestRawWpm,
            achievedAt: { $lt: target.achievedAt },
          },
          {
            bestWpm: target.bestWpm,
            bestAccuracy: target.bestAccuracy,
            bestRawWpm: target.bestRawWpm,
            achievedAt: target.achievedAt,
            _id: { $lt: target._id },
          },
        ],
      },
    },
    { $count: 'aheadCount' },
  ]);

  const aheadCount = aheadResult && aheadResult[0] ? aheadResult[0].aheadCount : 0;
  return formatLeaderboardEntry(target, aheadCount + 1);
}

/**
 * Factory for the leaderboard service supporting dependency injection of
 * Mongoose models and scoring configuration.
 */
function createLeaderboardService(deps = {}) {
  function getDependencies() {
    const models = resolveModels(deps, ['RaceResult', 'User']);
    const usersCollection =
      (models.User.collection && models.User.collection.name) || 'users';
    const speedCeilingWpm = getSpeedCeilingWpm(deps.speedCeilingWpm);
    return {
      RaceResult: models.RaceResult,
      User: models.User,
      usersCollection,
      speedCeilingWpm,
    };
  }

  async function queryLeaderboard({ scope, date, page, limit, userId, search }) {
    const { RaceResult, usersCollection, speedCeilingWpm } = getDependencies();
    const pagination = parsePagination({ page, limit });
    const dayBounds = scope === 'daily' ? getUtcDayBounds(date) : null;

    const basePipeline = buildBaseLeaderboardPipeline({
      usersCollection,
      start: dayBounds ? dayBounds.start : null,
      end: dayBounds ? dayBounds.end : null,
      speedCeilingWpm,
    });
    const normalizedSearch = typeof search === 'string' ? search.trim().slice(0, 40) : '';
    if (normalizedSearch) {
      const safeSearch = normalizedSearch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      basePipeline.push({ $match: { 'user.username': { $regex: safeSearch, $options: 'i' } } });
    }

    const [facetResult] = await RaceResult.aggregate([
      ...basePipeline,
      {
        $facet: {
          metadata: [{ $count: 'total' }],
          items: [{ $skip: pagination.skip }, { $limit: pagination.limit }],
        },
      },
    ]);

    const total =
      facetResult && facetResult.metadata && facetResult.metadata[0]
        ? facetResult.metadata[0].total
        : 0;
    const rawItems = (facetResult && facetResult.items) || [];

    const entries = rawItems.map((doc, idx) =>
      formatLeaderboardEntry(doc, pagination.skip + idx + 1)
    );

    let currentUser = null;
    if (userId !== undefined && userId !== null && String(userId).trim() !== '') {
      const targetId = validateUserIdParam(String(userId), 'userId');
      const existing = entries.find((entry) => entry.user.userId === targetId);
      if (existing) {
        currentUser = existing;
      } else {
        currentUser = await computeUserRank({
          RaceResult,
          usersCollection,
          userId: targetId,
          start: dayBounds ? dayBounds.start : null,
          end: dayBounds ? dayBounds.end : null,
          speedCeilingWpm,
        });
      }
    }

    return {
      scope,
      date: dayBounds ? dayBounds.dateKey : null,
      timezone: 'UTC',
      rankingRules: {
        primary: 'bestWpm (desc)',
        tieBreakers: ['bestAccuracy (desc)', 'bestRawWpm (desc)', 'achievedAt (asc)', 'userId (asc)'],
        speedCeilingWpm,
      },
      entries,
      pagination: buildPaginationMeta(pagination.page, pagination.limit, total),
      currentUser,
    };
  }

  async function getDailyLeaderboard(options = {}) {
    return queryLeaderboard({
      scope: 'daily',
      date: options.date,
      page: options.page,
      limit: options.limit,
      userId: options.userId,
      search: options.search,
    });
  }

  async function getAllTimeLeaderboard(options = {}) {
    return queryLeaderboard({
      scope: 'all-time',
      page: options.page,
      limit: options.limit,
      userId: options.userId,
      search: options.search,
    });
  }

  async function getUserRank({ scope = 'all-time', date, userId }) {
    const { RaceResult, usersCollection, speedCeilingWpm } = getDependencies();
    const dayBounds = scope === 'daily' ? getUtcDayBounds(date) : null;
    return computeUserRank({
      RaceResult,
      usersCollection,
      userId,
      start: dayBounds ? dayBounds.start : null,
      end: dayBounds ? dayBounds.end : null,
      speedCeilingWpm,
    });
  }

  return {
    getDailyLeaderboard,
    getAllTimeLeaderboard,
    getUserRank,
  };
}

const defaultService = createLeaderboardService();

module.exports = {
  createLeaderboardService,
  getDailyLeaderboard: (...args) => defaultService.getDailyLeaderboard(...args),
  getAllTimeLeaderboard: (...args) => defaultService.getAllTimeLeaderboard(...args),
  getUserRank: (...args) => defaultService.getUserRank(...args),
};
