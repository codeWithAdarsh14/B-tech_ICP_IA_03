'use strict';

const ACHIEVEMENTS = [
  { key: 'first_sprint', title: 'First Sprint', description: 'Complete your first race.', test: (s) => s.races >= 1 },
  { key: 'speed_starter', title: 'Speed Starter', description: 'Reach 30 net WPM.', test: (s) => s.bestWpm >= 30 },
  { key: 'speed_runner', title: 'Speed Runner', description: 'Reach 50 net WPM.', test: (s) => s.bestWpm >= 50 },
  { key: 'typing_expert', title: 'Typing Expert', description: 'Reach 75 net WPM.', test: (s) => s.bestWpm >= 75 },
  { key: 'speed_legend', title: 'Speed Legend', description: 'Reach 100 net WPM.', test: (s) => s.bestWpm >= 100 },
  { key: 'precision_beginner', title: 'Precision Beginner', description: 'Reach 90% accuracy.', test: (s) => s.bestAccuracy >= 90 },
  { key: 'sharp_fingers', title: 'Sharp Fingers', description: 'Reach 95% accuracy.', test: (s) => s.bestAccuracy >= 95 },
  { key: 'perfect_typist', title: 'Perfect Typist', description: 'Finish a race with 100% accuracy.', test: (s) => s.bestAccuracy >= 100 },
  { key: 'first_victory', title: 'First Victory', description: 'Win a multiplayer race.', test: (s) => s.wins >= 1 },
  { key: 'triple_champion', title: 'Triple Champion', description: 'Win 3 races.', test: (s) => s.wins >= 3 },
  { key: 'champion', title: 'Champion', description: 'Win 10 races.', test: (s) => s.wins >= 10 },
  { key: 'unstoppable', title: 'Unstoppable', description: 'Win 5 consecutive races.', test: (s) => s.winStreak >= 5 },
  { key: 'getting_started', title: 'Getting Started', description: 'Complete 5 races.', test: (s) => s.races >= 5 },
  { key: 'dedicated_racer', title: 'Dedicated Racer', description: 'Complete 25 races.', test: (s) => s.races >= 25 },
  { key: 'typing_veteran', title: 'Typing Veteran', description: 'Complete 100 races.', test: (s) => s.races >= 100 },
  { key: 'personal_best', title: 'Personal Best', description: 'Set a new personal best.', test: (s) => s.personalBest },
  { key: 'comeback', title: 'Comeback', description: 'Improve net WPM by 10 on the same passage.', test: (s) => s.comeback },
];

async function unlockRaceAchievements({ userId, raceId, RaceResult, Achievement }) {
  const history = await RaceResult.find({ userId, isDeleted: { $ne: true }, status: 'completed', isFlagged: { $ne: true }, disqualified: { $ne: true } })
    .sort({ completedAt: -1 }).lean();
  const wins = history.filter((r) => Number(r.placement) === 1).length;
  let winStreak = 0;
  for (const row of history) {
    if (Number(row.placement) !== 1) break;
    winStreak += 1;
  }
  const bestWpm = Math.max(0, ...history.map((r) => Number(r.wpm) || 0));
  const bestAccuracy = Math.max(0, ...history.map((r) => Number(r.accuracy) || 0));
  const current = history.find((r) => String(r.raceId) === String(raceId));
  const samePassage = current?.passageKey
    ? history.filter((r) => r.passageKey === current.passageKey && String(r.raceId) !== String(raceId))
    : [];
  const comeback = samePassage.some((r) => Number(current?.wpm) >= Number(r.wpm) + 10);
  const state = { races: history.length, wins, winStreak, bestWpm, bestAccuracy,
    personalBest: Boolean(current && Object.values(current.personalBests || {}).some(Boolean)), comeback };
  const unlocked = [];
  for (const item of ACHIEVEMENTS) {
    if (!item.test(state)) continue;
    const result = await Achievement.updateOne(
      { userId, key: item.key },
      { $setOnInsert: { userId, key: item.key, raceId, unlockedAt: new Date() } },
      { upsert: true }
    );
    if (result.upsertedCount) unlocked.push({ key: item.key, title: item.title, description: item.description });
  }
  return unlocked;
}

function listAchievementDefinitions() {
  return ACHIEVEMENTS.map(({ test, ...definition }) => definition);
}

module.exports = { ACHIEVEMENTS, unlockRaceAchievements, listAchievementDefinitions };
