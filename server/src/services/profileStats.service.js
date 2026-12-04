'use strict';

const mongoose = require('mongoose');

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
  parsePagination,
  buildPaginationMeta,
} = require('../utils/member4.helpers');
const { createLeaderboardService } = require('./leaderboard.service');
const { listAchievementDefinitions } = require('./achievement.service');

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
          totalWins: { $sum: { $cond: [{ $and: ['$isValidCompleted', { $eq: ['$placement', 1] }] }, 1, 0] } },
          totalSecondPlaces: { $sum: { $cond: [{ $and: ['$isValidCompleted', { $eq: ['$placement', 2] }] }, 1, 0] } },
          totalThirdPlaces: { $sum: { $cond: [{ $and: ['$isValidCompleted', { $eq: ['$placement', 3] }] }, 1, 0] } },
          totalScore: { $sum: { $cond: ['$isValidCompleted', { $ifNull: ['$score', 0] }, 0] } },
          bestScore: { $max: { $cond: ['$isValidCompleted', { $ifNull: ['$score', 0] }, null] } },
          totalErrors: { $sum: { $cond: ['$isValidCompleted', { $ifNull: ['$errorCount', { $ifNull: ['$totalErrors', 0] }] }, 0] } },
          lastRaceAt: { $max: '$effectiveDate' },
        },
      },
    ]);

    const totalRacesPlayed = aggRow ? aggRow.totalRacesPlayed : 0;
    const totalRacesCompleted = aggRow ? aggRow.totalRacesCompleted : 0;
    const [fastestByPassage] = totalRacesCompleted > 0 ? await RaceResult.aggregate([
      { $match: { userId: targetUser._id, status: { $in: ['completed', null] }, completed: { $ne: false }, isDeleted: { $ne: true }, isFlagged: { $ne: true }, disqualified: { $ne: true }, passageKey: { $exists: true, $ne: null }, durationMs: { $gt: 0 } } },
      { $group: { _id: '$passageKey', bestTime: { $min: '$durationMs' } } },
      { $group: { _id: null, fastestTimeMs: { $min: '$bestTime' } } },
    ]) : [];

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
        totalWins: aggRow ? aggRow.totalWins : 0,
        totalSecondPlaces: aggRow ? aggRow.totalSecondPlaces : 0,
        totalThirdPlaces: aggRow ? aggRow.totalThirdPlaces : 0,
        totalScore: aggRow ? aggRow.totalScore : 0,
        bestScore: aggRow ? aggRow.bestScore || 0 : 0,
        fastestComparableTimeMs: fastestByPassage?.fastestTimeMs ?? null,
        totalErrors: aggRow ? aggRow.totalErrors : 0,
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

  async function getRaceHistory({ userId, requester = null, page, limit }) {
    const { RaceResult } = resolveModels(deps, ['RaceResult', 'User']);
    const targetUser = await findAndAuthorizeUser(userId, requester);
    const pagination = parsePagination({ page, limit });
    const filter = { userId: targetUser._id, isDeleted: { $ne: true } };
    const [rows, total] = await Promise.all([
      RaceResult.find(filter).sort({ completedAt: -1, createdAt: -1 }).skip(pagination.skip).limit(pagination.limit).lean(),
      RaceResult.countDocuments(filter),
    ]);
    return {
      entries: rows.map((row) => ({
        raceId: String(row.raceId || ''), roomCode: row.roomCode || null,
        playerName: row.playerName || targetUser.username,
        placement: row.placement || null, netWpm: row.wpm ?? row.netWpm ?? 0,
        rawWpm: row.rawWpm ?? row.grossWpm ?? 0, accuracy: row.accuracy ?? 0,
        durationMs: row.durationMs ?? 0, score: row.score ?? 0,
        status: row.status || (row.completed ? 'completed' : 'abandoned'),
        completedAt: row.completedAt || row.createdAt,
      })),
      pagination: buildPaginationMeta(pagination.page, pagination.limit, total),
    };
  }

  async function getRaceReport({ userId, requester = null, raceId }) {
    const { RaceResult, Race } = resolveModels(deps, ['RaceResult', 'User', 'Race']);
    const targetUser = await findAndAuthorizeUser(userId, requester);
    if (!mongoose.isValidObjectId(String(raceId || ''))) throw new ValidationError('Invalid raceId');
    const normalizedRaceId = new mongoose.Types.ObjectId(String(raceId));
    const ownerResult = await RaceResult.findOne({ raceId: normalizedRaceId, userId: targetUser._id, isDeleted: { $ne: true } });
    if (!ownerResult) throw new NotFoundError('Race result not found');
    const [race, rows] = await Promise.all([
      Race.findById(normalizedRaceId).lean(),
      RaceResult.find({ raceId: normalizedRaceId, isDeleted: { $ne: true } }).sort({ placement: 1, completedAt: 1 }).lean(),
    ]);
    return {
      race: race ? { raceId: String(race._id), roomId: String(race.roomId), startedAt: race.startedAt, endedAt: race.endedAt, status: race.status, targetText: race.targetText } : null,
      results: rows.map((row) => ({
        userId: String(row.userId), username: row.playerName || 'Player', avatar: row.avatar || null,
        roomCode: row.roomCode || null,
        place: row.placement || null, netWpm: row.wpm ?? row.netWpm ?? 0,
        rawWpm: row.rawWpm ?? row.grossWpm ?? 0, accuracy: row.accuracy ?? 0,
        typedCharacters: row.typedCharacters ?? row.charactersTyped ?? 0,
        correctCharacters: row.correctCharacters ?? 0, incorrectCharacters: row.incorrectCharacters ?? 0,
        errors: row.errorCount ?? row.totalErrors ?? 0, wordsCompleted: row.wordsTyped ?? 0,
        durationMs: row.durationMs ?? 0, completedAt: row.completedAt || null,
        status: row.status || 'completed', score: row.score ?? 0,
        personalBests: row.personalBests || {},
      })),
    };
  }

  async function getAchievements({ userId, requester = null }) {
    const { RaceResult } = resolveModels(deps, ['RaceResult', 'User']);
    const targetUser = await findAndAuthorizeUser(userId, requester);
    const Achievement = deps.Achievement || require('../models/Achievement');
    const [unlockedRows, results] = await Promise.all([
      Achievement.find({ userId: targetUser._id }).lean(),
      RaceResult.find({ userId: targetUser._id, completed: true, isFlagged: { $ne: true }, disqualified: { $ne: true }, isDeleted: { $ne: true } })
        .select('wpm accuracy placement personalBests').sort({ completedAt: -1 }).lean(),
    ]);
    const wins = results.filter((row) => Number(row.placement) === 1).length;
    let winStreak = 0;
    for (const row of results) { if (Number(row.placement) !== 1) break; winStreak += 1; }
    const current = {
      races: results.length, wins, winStreak,
      bestWpm: Math.max(0, ...results.map((row) => Number(row.wpm) || 0)),
      bestAccuracy: Math.max(0, ...results.map((row) => Number(row.accuracy) || 0)),
    };
    const unlockedByKey = new Map(unlockedRows.map((row) => [row.key, row]));
    const progressFor = (key) => {
      const thresholds = {
        first_sprint: [current.races, 1], speed_starter: [current.bestWpm, 30], speed_runner: [current.bestWpm, 50],
        typing_expert: [current.bestWpm, 75], speed_legend: [current.bestWpm, 100], precision_beginner: [current.bestAccuracy, 90],
        sharp_fingers: [current.bestAccuracy, 95], perfect_typist: [current.bestAccuracy, 100], first_victory: [wins, 1],
        triple_champion: [wins, 3], champion: [wins, 10], unstoppable: [winStreak, 5], getting_started: [current.races, 5],
        dedicated_racer: [current.races, 25], typing_veteran: [current.races, 100],
      }[key];
      return thresholds ? { current: thresholds[0], target: thresholds[1], percent: Math.min(100, Math.round((thresholds[0] / thresholds[1]) * 100)) } : null;
    };
    return listAchievementDefinitions().map((definition) => {
      const unlocked = unlockedByKey.get(definition.key);
      return { ...definition, unlocked: Boolean(unlocked), unlockedAt: unlocked?.unlockedAt || null, progress: progressFor(definition.key) };
    });
  }

  return {
    getProfileStatistics,
    getTypingHeatmap,
    getRaceHistory,
    getRaceReport,
    getAchievements,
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
