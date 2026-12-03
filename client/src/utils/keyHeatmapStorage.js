const STORAGE_PREFIX = 'typerace_key_heatmap_';

function getStorageKey(userId) {
  return `${STORAGE_PREFIX}${userId || 'guest'}`;
}

export function loadSavedKeyHeatmap(userId) {
  if (typeof window === 'undefined' || !window.localStorage) {
    return {};
  }
  try {
    const raw = window.localStorage.getItem(getStorageKey(userId));
    return raw ? JSON.parse(raw) : {};
  } catch (_err) {
    return {};
  }
}

export function mergeKeyHeatmaps(baseMap = {}, additionMap = {}) {
  const merged = { ...baseMap };

  Object.entries(additionMap).forEach(([key, stats]) => {
    if (!stats || typeof stats !== 'object') return;
    const prev = merged[key] || {
      attempts: 0,
      correct: 0,
      errors: 0,
      mistypedAs: {},
    };

    const nextMistyped = { ...(prev.mistypedAs || {}) };
    Object.entries(stats.mistypedAs || {}).forEach(([wrongKey, count]) => {
      nextMistyped[wrongKey] = (nextMistyped[wrongKey] || 0) + (Number(count) || 0);
    });

    merged[key] = {
      attempts: (prev.attempts || 0) + (stats.attempts || 0),
      correct: (prev.correct || 0) + (stats.correct || 0),
      errors: (prev.errors || 0) + (stats.errors || 0),
      mistypedAs: nextMistyped,
    };
  });

  return merged;
}

export function saveRaceKeyHeatmap(userId, raceKeyStats) {
  if (
    typeof window === 'undefined' ||
    !window.localStorage ||
    !raceKeyStats ||
    Object.keys(raceKeyStats).length === 0
  ) {
    return;
  }
  const existing = loadSavedKeyHeatmap(userId);
  const merged = mergeKeyHeatmaps(existing, raceKeyStats);
  try {
    window.localStorage.setItem(getStorageKey(userId), JSON.stringify(merged));
  } catch (_err) {
    // Ignore storage quota errors
  }
}
