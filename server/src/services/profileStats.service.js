'use strict';

const {
  resolveModels,
  getSpeedCeilingWpm,
  validateUserIdParam,
  parseUtcDateString,
  parsePositiveInt,
  formatUtcDate,
  roundTo,
  sanitizePublicUser,
  isUserVisibleOnLeaderboard,
  NotFoundError,
  ForbiddenError,
  ValidationError,
} = require('../utils/member4.helpers');
const { createLeaderboardService } = require('./leaderboard.service');

const MAX_HEATMAP_DAYS = 730;
const DEFAULT_HEATMAP_DAYS = 365;

function validateTimezone(tz) {
  if (tz === undefined || tz === null || String(tz).trim() === '') {
    return 'UTC';
  }
  const trimmed = String(tz).trim();
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: trimmed });
    return trimmed;
  } catch {
    throw new ValidationError(`Invalid "timezone" parameter: "${trimmed}"`);
  }
}

function formatDateInTimezone(date, timeZone) {
  if (timeZone === 'UTC') {
    return formatUtcDate(date);
  }
  // en-CA produces YYYY-MM-DD consistently
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function addCalendarDays(dateKey, deltaDays) {
  const base = parseUtcDateString(dateKey, 'date');
  const shifted = new Date(base.getTime() + deltaDays * 24 * 60 * 60 * 1000);
  return formatUtcDate(shifted);
}

function enumerateDateKeys(startDateKey, endDateKey) {
  const start = parseUtcDateString(startDateKey, 'startDate');
  const end = parseUtcDateString(endDateKey, 'endDate');
  const diffDays = Math.round((end.getTime() - start.getTime()) / (24 * 60 * 60 * 1000)) + 1;
  if (diffDays < 1) {
    throw new ValidationError('"startDate" must be on or before "endDate"');
  }
  if (diffDays > MAX_HEATMAP_DAYS) {
    throw new ValidationError(`Date range cannot exceed ${MAX_HEATMAP_DAYS} days`);
  }

  const keys = [];
  for (let i = 0; i < diffDays; i += 1) {
    keys.push(formatUtcDate(new Date(start.getTime() + i * 24 * 60 * 60 * 1000)));
  }
  return keys;
}

function resolveHeatmapDateRange({ startDate, endDate, days, timezone }) {
  const now = new Date();
  const todayKey = formatDateInTimezone(now, timezone);

  if (startDate || endDate) {
    const resolvedEndKey = endDate
      ? formatUtcDate(parseUtcDateString(endDate, 'endDate'))
      : todayKey;
    const resolvedStartKey = startDate
      ? formatUtcDate(parseUtcDateString(startDate, 'startDate'))
      : addCalendarDays(resolvedEndKey, -(DEFAULT_HEATMAP_DAYS - 1));

    const dateKeys = enumerateDateKeys(resolvedStartKey, resolvedEndKey);
    return {
      startDateKey: resolvedStartKey,
      endDateKey: resolvedEndKey,
      dateKeys,
      // Pad +/- 1 UTC day around calendar range to cover all IANA timezone offsets safely
      queryStartUtc: new Date(parseUtcDateString(resolvedStartKey, 'startDate').getTime() - 24 * 60 * 60 * 1000),
      queryEndUtc: new Date(parseUtcDateString(resolvedEndKey, 'endDate').getTime() + 48 * 60 * 60 * 1000),
    };
  }

  const spanDays = parsePositiveInt(days, 'days', DEFAULT_HEATMAP_DAYS, MAX_HEATMAP_DAYS);
  const resolvedEndKey = todayKey;
  const resolvedStartKey = addCalendarDays(resolvedEndKey, -(spanDays - 1));
  const dateKeys = enumerateDateKeys(resolvedStartKey, resolvedEndKey);

  return {
    startDateKey: resolvedStartKey,
    endDateKey: resolvedEndKey,
    dateKeys,
    queryStartUtc: new Date(parseUtcDateString(resolvedStartKey, 'startDate').getTime() - 24 * 60 * 60 * 1000),
    queryEndUtc: new Date(parseUtcDateString(resolvedEndKey, 'endDate').getTime() + 48 * 60 * 60 * 1000),
  };
}

function computeIntensityLevel(count, maxDailyCount) {
  if (!count || count <= 0) return 0;
  if (maxDailyCount <= 4) {
    return Math.min(4, count);
  }
  return Math.min(4, Math.ceil((count / maxDailyCount) * 4));
}

function computeStreaks(days) {
  let longestStreak = 0;
  let running = 0;
  for (const day of days) {
    if (day.count > 0) {
      running += 1;
      if (running > longestStreak) longestStreak = running;
    } else {
      running = 0;
    }
  }

  // Current streak counts backwards from the end of the range (or yesterday if today has 0)
  let currentStreak = 0;
  let idx = days.length - 1;
  if (idx >= 0 && days[idx].count === 0) {
    idx -= 1;
  }
  while (idx >= 0 && days[idx].count > 0) {
    currentStreak += 1;
    idx -= 1;
  }

  return { currentStreak, longestStreak };
}

function canViewUserProfile(targetUser, requester) {
  if (!targetUser || targetUser.isDeleted === true) {
    return false;
  }
  const isPublic =
    targetUser.isProfilePublic !== false &&
    (!targetUser.privacy || targetUser.privacy.showStats !== false);

  if (isPublic) return true;
  if (!requester) return false;

  const requesterId = String(requester._id || requester.id || requester.userId || '');
  const targetId = String(targetUser._id || targetUser.id || '');
  const isOwner = requesterId !== '' && requesterId === targetId;
  const isAdmin = requester.role === 'admin' || requester.isAdmin === true;
  return isOwner || isAdmin;
}

function createProfileStatsService(deps = {}) {
  const leaderboardService = deps.leaderboardService || createLeaderboardService(deps);

  async function findAndAuthorizeUser(userId, requester) {
    const validatedId = validateUserIdParam(userId, 'userId');
    const { User } = resolveModels(deps, ['User']);

    const user = await User.findOne({ _id: validatedId });
    if (!user || user.isDeleted === true) {
      throw new NotFoundError('User not found');
    }

    if (!canViewUserProfile(user, requester)) {
      throw new ForbiddenError('This user profile is private');
    }

    return user;
  }

  async function getProfileStatistics({ userId, requester = null }) {
    const { RaceResult } = resolveModels(deps, ['RaceResult', 'User']);
    const speedCeilingWpm = getSpeedCeilingWpm(deps.speedCeilingWpm);
    const targetUser = await findAndAuthorizeUser(userId, requester);

    const [aggRow] = await RaceResult.aggregate([
      {
        $match: {
          userId: targetUser._id,
          isDeleted: { $ne: true },
        },
      },
      {
        $addFields: {
          effectiveDate: { $ifNull: ['$completedAt', '$createdAt'] },
          isValidCompleted: {
            $and: [
              { $ne: ['$isFlagged', true] },
              { $ne: ['$disqualified', true] },
              { $ne: ['$completed', false] },
              {
                $or: [
                  { $eq: ['$status', 'completed'] },
                  { $not: ['$status'] },
                ],
              },
              { $gte: ['$wpm', 0] },
              { $lte: ['$wpm', speedCeilingWpm] },
            ],
          },
          derivedWords: {
            $ifNull: [
              '$wordsTyped',
              {
                $floor: {
                  $divide: [{ $ifNull: ['$charactersTyped', 0] }, 5],
                },
              },
            ],
          },
          derivedCharacters: {
            $ifNull: [
              '$charactersTyped',
              { $multiply: [{ $ifNull: ['$wordsTyped', 0] }, 5] },
            ],
          },
          derivedDurationMs: {
            $ifNull: [
              '$durationMs',
              { $multiply: [{ $ifNull: ['$durationSeconds', 0] }, 1000] },
            ],
          },
        },
      },
      {
        $group: {
          _id: '$userId',
          totalRacesPlayed: { $sum: 1 },
          totalRacesCompleted: {
            $sum: { $cond: ['$isValidCompleted', 1, 0] },
          },
          wpmSum: {
            $sum: { $cond: ['$isValidCompleted', '$wpm', 0] },
          },
          highestWpm: {
            $max: { $cond: ['$isValidCompleted', '$wpm', null] },
          },
          rawWpmSum: {
            $sum: {
              $cond: [
                '$isValidCompleted',
                { $ifNull: ['$rawWpm', '$wpm'] },
                0,
              ],
            },
          },
          bestRawWpm: {
            $max: {
              $cond: [
                '$isValidCompleted',
                { $ifNull: ['$rawWpm', '$wpm'] },
                null,
              ],
            },
          },
          accuracySum: {
            $sum: { $cond: ['$isValidCompleted', '$accuracy', 0] },
          },
          bestAccuracy: {
            $max: { $cond: ['$isValidCompleted', '$accuracy', null] },
          },
          totalWordsTyped: {
            $sum: { $cond: ['$isValidCompleted', '$derivedWords', 0] },
          },
          totalCharactersTyped: {
            $sum: { $cond: ['$isValidCompleted', '$derivedCharacters', 0] },
          },
          totalDurationMs: {
            $sum: { $cond: ['$isValidCompleted', '$derivedDurationMs', 0] },
          },
          lastRaceAt: { $max: '$effectiveDate' },
        },
      },
    ]);

    const totalRacesPlayed = aggRow ? aggRow.totalRacesPlayed : 0;
    const totalRacesCompleted = aggRow ? aggRow.totalRacesCompleted : 0;

    let allTimeRank = null;
    let dailyRank = null;
    if (totalRacesCompleted > 0 && isUserVisibleOnLeaderboard(targetUser)) {
      const [allTimeEntry, dailyEntry] = await Promise.all([
        leaderboardService.getUserRank({ scope: 'all-time', userId: String(targetUser._id) }),
        leaderboardService.getUserRank({ scope: 'daily', userId: String(targetUser._id) }),
      ]);
      allTimeRank = allTimeEntry ? allTimeEntry.rank : null;
      dailyRank = dailyEntry ? dailyEntry.rank : null;
    }

    return {
      user: sanitizePublicUser(targetUser),
      statistics: {
        totalRacesPlayed,
        totalRacesCompleted,
        completionRate:
          totalRacesPlayed > 0
            ? roundTo((totalRacesCompleted / totalRacesPlayed) * 100, 2)
            : 0,
        averageWpm:
          totalRacesCompleted > 0
            ? roundTo(aggRow.wpmSum / totalRacesCompleted, 2)
            : 0,
        highestWpm:
          totalRacesCompleted > 0 && aggRow.highestWpm !== null
            ? roundTo(aggRow.highestWpm, 2)
            : 0,
        averageRawWpm:
          totalRacesCompleted > 0
            ? roundTo(aggRow.rawWpmSum / totalRacesCompleted, 2)
            : 0,
        bestRawWpm:
          totalRacesCompleted > 0 && aggRow.bestRawWpm !== null
            ? roundTo(aggRow.bestRawWpm, 2)
            : 0,
        averageAccuracy:
          totalRacesCompleted > 0
            ? roundTo(aggRow.accuracySum / totalRacesCompleted, 2)
            : 0,
        bestAccuracy:
          totalRacesCompleted > 0 && aggRow.bestAccuracy !== null
            ? roundTo(aggRow.bestAccuracy, 2)
            : 0,
        totalWordsTyped: aggRow ? aggRow.totalWordsTyped : 0,
        totalCharactersTyped: aggRow ? aggRow.totalCharactersTyped : 0,
        totalTimeTypingSeconds: aggRow
          ? roundTo(aggRow.totalDurationMs / 1000, 2)
          : 0,
        allTimeRank,
        dailyRank,
        lastRaceAt:
          aggRow && aggRow.lastRaceAt
            ? new Date(aggRow.lastRaceAt).toISOString()
            : null,
      },
    };
  }

  async function getTypingHeatmap({ userId, requester = null, startDate, endDate, days, timezone }) {
    const { RaceResult } = resolveModels(deps, ['RaceResult', 'User']);
    const speedCeilingWpm = getSpeedCeilingWpm(deps.speedCeilingWpm);
    const targetUser = await findAndAuthorizeUser(userId, requester);
    const resolvedTimezone = validateTimezone(timezone);

    const range = resolveHeatmapDateRange({
      startDate,
      endDate,
      days,
      timezone: resolvedTimezone,
    });

    const groupedRows = await RaceResult.aggregate([
      {
        $addFields: {
          effectiveDate: { $ifNull: ['$completedAt', '$createdAt'] },
        },
      },
      {
        $match: {
          userId: targetUser._id,
          isDeleted: { $ne: true },
          isFlagged: { $ne: true },
          disqualified: { $ne: true },
          effectiveDate: {
            $gte: range.queryStartUtc,
            $lt: range.queryEndUtc,
          },
        },
      },
      {
        $addFields: {
          dateKey: {
            $dateToString: {
              format: '%Y-%m-%d',
              date: '$effectiveDate',
              timezone: resolvedTimezone,
            },
          },
          isValidCompleted: {
            $and: [
              { $ne: ['$completed', false] },
              {
                $or: [
                  { $eq: ['$status', 'completed'] },
                  { $not: ['$status'] },
                ],
              },
              { $gte: ['$wpm', 0] },
              { $lte: ['$wpm', speedCeilingWpm] },
            ],
          },
          derivedWords: {
            $ifNull: [
              '$wordsTyped',
              {
                $floor: {
                  $divide: [{ $ifNull: ['$charactersTyped', 0] }, 5],
                },
              },
            ],
          },
        },
      },
      {
        $match: {
          dateKey: {
            $gte: range.startDateKey,
            $lte: range.endDateKey,
          },
        },
      },
      {
        $group: {
          _id: '$dateKey',
          count: { $sum: 1 },
          completedCount: {
            $sum: { $cond: ['$isValidCompleted', 1, 0] },
          },
          wpmSum: {
            $sum: { $cond: ['$isValidCompleted', '$wpm', 0] },
          },
          wordsTyped: {
            $sum: { $cond: ['$isValidCompleted', '$derivedWords', 0] },
          },
        },
      },
      { $sort: { _id: 1 } },
    ]);

    const byDate = new Map();
    let maxDailyCount = 0;
    for (const row of groupedRows) {
      byDate.set(row._id, row);
      if (row.count > maxDailyCount) {
        maxDailyCount = row.count;
      }
    }

    let totalActivities = 0;
    let totalCompleted = 0;
    let activeDays = 0;

    const activityDays = range.dateKeys.map((dateKey) => {
      const row = byDate.get(dateKey);
      if (!row) {
        return {
          date: dateKey,
          count: 0,
          completedCount: 0,
          averageWpm: 0,
          wordsTyped: 0,
          level: 0,
        };
      }

      totalActivities += row.count;
      totalCompleted += row.completedCount;
      if (row.count > 0) activeDays += 1;

      return {
        date: dateKey,
        count: row.count,
        completedCount: row.completedCount,
        averageWpm:
          row.completedCount > 0 ? roundTo(row.wpmSum / row.completedCount, 2) : 0,
        wordsTyped: row.wordsTyped || 0,
        level: computeIntensityLevel(row.count, maxDailyCount),
      };
    });

    const streaks = computeStreaks(activityDays);

    return {
      user: sanitizePublicUser(targetUser),
      range: {
        startDate: range.startDateKey,
        endDate: range.endDateKey,
        timezone: resolvedTimezone,
        totalDays: activityDays.length,
      },
      summary: {
        totalActivities,
        totalCompleted,
        activeDays,
        maxDailyCount,
        currentStreak: streaks.currentStreak,
        longestStreak: streaks.longestStreak,
      },
      days: activityDays,
    };
  }

  return {
    getProfileStatistics,
    getTypingHeatmap,
  };
}

const defaultService = createProfileStatsService();

module.exports = {
  MAX_HEATMAP_DAYS,
  DEFAULT_HEATMAP_DAYS,
  createProfileStatsService,
  getProfileStatistics: (...args) => defaultService.getProfileStatistics(...args),
  getTypingHeatmap: (...args) => defaultService.getTypingHeatmap(...args),
};
