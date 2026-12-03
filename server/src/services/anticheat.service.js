const DEFAULT_SPEED_CEILING_WPM = 220;
const BURST_WINDOW_MS = 2000;
const BURST_WINDOW_SPEED_CEILING_WPM = 300;
const LOW_VARIANCE_THRESHOLD_MS = 12;
const LOW_VARIANCE_MIN_KEYS = 50;
const PASTE_SAME_TIMESTAMP_THRESHOLD = 20;
const IMPOSSIBLE_FIRST_KEY_MS = 120;
const SUSPICIOUS_SCORE_THRESHOLD = 0.8;

const SIGNAL_WEIGHTS = Object.freeze({
  LOW_KEY_INTERVAL_VARIANCE: 0.6,
  BLUR: 0.4,
  IMPOSSIBLE_FIRST_KEY: 0.3,
  SEQUENCE_GAP: 0.5,
});

const roundToTwo = (value) => {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 0;
  }
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
};

const isFiniteNonNegative = (value) => {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
};

const resolveSpeedCeiling = (options) => {
  if (
    options !== null &&
    typeof options === 'object' &&
    typeof options.speedCeilingWpm === 'number' &&
    Number.isFinite(options.speedCeilingWpm) &&
    options.speedCeilingWpm > 0
  ) {
    return options.speedCeilingWpm;
  }

  const envCeiling = Number(process.env.SPEED_CEILING_WPM);
  if (Number.isFinite(envCeiling) && envCeiling > 0) {
    return envCeiling;
  }

  return DEFAULT_SPEED_CEILING_WPM;
};

const extractKeyEvents = (batchesOrKeys) => {
  if (!Array.isArray(batchesOrKeys) || batchesOrKeys.length === 0) {
    return [];
  }

  const looksLikeBatches = batchesOrKeys.some(
    (item) =>
      item !== null &&
      typeof item === 'object' &&
      !Array.isArray(item) &&
      ('seq' in item || 'keys' in item)
  );

  if (!looksLikeBatches) {
    return batchesOrKeys
      .filter(
        (event) =>
          event !== null &&
          typeof event === 'object' &&
          !Array.isArray(event) &&
          typeof event.k === 'string' &&
          event.k.length > 0
      )
      .map((event) => ({
        k: event.k,
        t: isFiniteNonNegative(event.t) ? event.t : null,
        isPaste: Boolean(event.isPaste || event.paste),
      }));
  }

  const seenSeq = new Set();
  const validBatches = [];

  for (const batch of batchesOrKeys) {
    if (
      batch === null ||
      typeof batch !== 'object' ||
      Array.isArray(batch) ||
      !Number.isInteger(batch.seq) ||
      batch.seq < 0 ||
      !Array.isArray(batch.keys) ||
      seenSeq.has(batch.seq)
    ) {
      continue;
    }
    seenSeq.add(batch.seq);
    validBatches.push(batch);
  }

  validBatches.sort((a, b) => a.seq - b.seq);

  const events = [];
  for (const batch of validBatches) {
    for (const event of batch.keys) {
      if (
        event === null ||
        typeof event !== 'object' ||
        Array.isArray(event) ||
        typeof event.k !== 'string' ||
        event.k.length === 0
      ) {
        continue;
      }
      events.push({
        k: event.k,
        t: isFiniteNonNegative(event.t) ? event.t : null,
        isPaste: Boolean(event.isPaste || event.paste),
      });
    }
  }

  return events;
};

const isPrintableKey = (key) => {
  return typeof key === 'string' && key !== 'Backspace' && key !== '\b' && Array.from(key).length === 1;
};

const checkSpeedCeiling = (netWpm, keyEvents, options = {}) => {
  const speedCeilingWpm = resolveSpeedCeiling(options);
  const safeNetWpm = isFiniteNonNegative(netWpm) ? netWpm : 0;
  const exceedsNetWpmCeiling = safeNetWpm > speedCeilingWpm;

  const timedPrintable = extractKeyEvents(keyEvents)
    .filter((event) => isPrintableKey(event.k) && event.t !== null)
    .sort((a, b) => a.t - b.t);

  let maxWindowWpm = 0;
  let left = 0;
  const windowMinutes = BURST_WINDOW_MS / 60000;

  for (let right = 0; right < timedPrintable.length; right += 1) {
    while (timedPrintable[right].t - timedPrintable[left].t > BURST_WINDOW_MS) {
      left += 1;
    }
    const charsInWindow = right - left + 1;
    const windowWpm = (charsInWindow / 5) / windowMinutes;
    if (windowWpm > maxWindowWpm) {
      maxWindowWpm = windowWpm;
    }
  }

  const exceedsBurstWindow = maxWindowWpm > BURST_WINDOW_SPEED_CEILING_WPM;
  const roundedMaxWindowWpm = roundToTwo(maxWindowWpm);

  return {
    exceedsNetWpmCeiling,
    exceedsBurstWindow,
    isHardFlag: exceedsNetWpmCeiling || exceedsBurstWindow,
    netWpm: roundToTwo(safeNetWpm),
    speedCeilingWpm,
    maxWindowWpm: roundedMaxWindowWpm,
    burstWindowCeilingWpm: BURST_WINDOW_SPEED_CEILING_WPM,
  };
};

const checkKeyIntervalVariance = (batchesOrKeys) => {
  const events = extractKeyEvents(batchesOrKeys).filter((event) => event.t !== null);
  const keyCount = events.length;

  if (keyCount < LOW_VARIANCE_MIN_KEYS) {
    return {
      triggered: false,
      weight: 0,
      stdDevMs: null,
      keyCount,
      intervalCount: Math.max(0, keyCount - 1),
    };
  }

  const sorted = [...events].sort((a, b) => a.t - b.t);
  const intervals = [];
  for (let i = 1; i < sorted.length; i += 1) {
    const delta = sorted[i].t - sorted[i - 1].t;
    if (Number.isFinite(delta) && delta >= 0) {
      intervals.push(delta);
    }
  }

  if (intervals.length === 0) {
    return {
      triggered: false,
      weight: 0,
      stdDevMs: null,
      keyCount,
      intervalCount: 0,
    };
  }

  const mean = intervals.reduce((sum, val) => sum + val, 0) / intervals.length;
  const variance =
    intervals.reduce((sum, val) => sum + (val - mean) ** 2, 0) / intervals.length;
  const rawStdDevMs = Math.sqrt(variance);
  const triggered = rawStdDevMs < LOW_VARIANCE_THRESHOLD_MS;
  const stdDevMs = roundToTwo(rawStdDevMs);

  return {
    triggered,
    weight: triggered ? SIGNAL_WEIGHTS.LOW_KEY_INTERVAL_VARIANCE : 0,
    stdDevMs,
    keyCount,
    intervalCount: intervals.length,
  };
};

const checkPaste = (batchesOrKeys, telemetry = {}) => {
  const safeTelemetry =
    telemetry !== null && typeof telemetry === 'object' && !Array.isArray(telemetry)
      ? telemetry
      : {};

  const events = extractKeyEvents(batchesOrKeys);
  const hasKeyPasteFlag = events.some((event) => event.isPaste || event.k === 'Paste');
  const explicitPasteCount = isFiniteNonNegative(safeTelemetry.pasteCount)
    ? safeTelemetry.pasteCount
    : Array.isArray(safeTelemetry.pasteEvents)
      ? safeTelemetry.pasteEvents.length
      : 0;
  const explicitPaste = Boolean(safeTelemetry.hasPaste) || explicitPasteCount > 0 || hasKeyPasteFlag;

  const countsByTimestamp = new Map();
  let sameTimestampMaxCount = 0;

  for (const event of events) {
    if (!isPrintableKey(event.k) || event.t === null) {
      continue;
    }
    const nextCount = (countsByTimestamp.get(event.t) ?? 0) + 1;
    countsByTimestamp.set(event.t, nextCount);
    if (nextCount > sameTimestampMaxCount) {
      sameTimestampMaxCount = nextCount;
    }
  }

  const burstPasteDetected = sameTimestampMaxCount > PASTE_SAME_TIMESTAMP_THRESHOLD;
  const triggered = explicitPaste || burstPasteDetected;

  return {
    triggered,
    isHardFlag: triggered,
    explicitPaste,
    burstPasteDetected,
    sameTimestampMaxCount,
  };
};

const checkBlur = (telemetry = {}) => {
  const safeTelemetry =
    telemetry !== null && typeof telemetry === 'object' && !Array.isArray(telemetry)
      ? telemetry
      : {};

  const blurEventsCount = Array.isArray(safeTelemetry.blurEvents)
    ? safeTelemetry.blurEvents.length
    : 0;
  const blurCount = isFiniteNonNegative(safeTelemetry.blurCount)
    ? safeTelemetry.blurCount
    : blurEventsCount;
  const triggered = Boolean(safeTelemetry.hasBlur) || blurCount > 0;

  return {
    triggered,
    weight: triggered ? SIGNAL_WEIGHTS.BLUR : 0,
    blurCount,
  };
};

/**
 * Detects an impossibly fast first keystroke (< 120 ms after raceStartTimeMs).
 * Expects keystroke timestamps (`event.t`) and `raceStartTimeMs` to share the same time base.
 * Negative latencies are not flagged.
 */
const checkImpossibleFirstKey = (batchesOrKeys, raceStartTimeMs = 0) => {
  const safeStart = isFiniteNonNegative(raceStartTimeMs) ? raceStartTimeMs : 0;
  const events = extractKeyEvents(batchesOrKeys).filter((event) => event.t !== null);

  if (events.length === 0) {
    return {
      triggered: false,
      weight: 0,
      firstKeyLatencyMs: null,
    };
  }

  let earliestTs = events[0].t;
  for (let i = 1; i < events.length; i += 1) {
    if (events[i].t < earliestTs) {
      earliestTs = events[i].t;
    }
  }

  const rawLatencyMs = earliestTs - safeStart;
  const triggered = rawLatencyMs >= 0 && rawLatencyMs < IMPOSSIBLE_FIRST_KEY_MS;
  const latencyMs = roundToTwo(rawLatencyMs);

  return {
    triggered,
    weight: triggered ? SIGNAL_WEIGHTS.IMPOSSIBLE_FIRST_KEY : 0,
    firstKeyLatencyMs: latencyMs,
  };
};

const checkSequenceGap = (scoringResult = {}) => {
  const safeScoring =
    scoringResult !== null && typeof scoringResult === 'object' && !Array.isArray(scoringResult)
      ? scoringResult
      : {};

  const seqInfo =
    safeScoring.sequenceInfo !== null &&
    typeof safeScoring.sequenceInfo === 'object' &&
    !Array.isArray(safeScoring.sequenceInfo)
      ? safeScoring.sequenceInfo
      : {};

  const missingFromTop = Array.isArray(safeScoring.missingSequences)
    ? safeScoring.missingSequences
    : [];
  const missingFromInfo = Array.isArray(seqInfo.missingSequences) ? seqInfo.missingSequences : [];

  const missingSequences =
    missingFromTop.length > 0 ? [...missingFromTop] : [...missingFromInfo];

  const triggered =
    Boolean(safeScoring.hasMissingSequences) ||
    Boolean(seqInfo.hasMissingSequences) ||
    missingSequences.length > 0;

  return {
    triggered,
    weight: triggered ? SIGNAL_WEIGHTS.SEQUENCE_GAP : 0,
    missingSequences,
  };
};

/**
 * Evaluates server-scored race data and normalized keystroke batches for anti-cheat signals.
 * Expects `input.scoringResult` from `scoring.service.js`, deduplicated/normalized `input.batches` (or `keys`),
 * `input.raceStartTimeMs` in the same time base as keystroke `t` values, and optional `input.telemetry`.
 */
const evaluateAntiCheat = (input = {}, options = {}) => {
  const safeInput =
    input !== null && typeof input === 'object' && !Array.isArray(input) ? input : {};

  const scoringResult =
    safeInput.scoringResult !== null &&
    typeof safeInput.scoringResult === 'object' &&
    !Array.isArray(safeInput.scoringResult)
      ? safeInput.scoringResult
      : {};

  const batchesOrKeys = safeInput.batches ?? safeInput.keys ?? [];
  const telemetry = safeInput.telemetry ?? {
    hasPaste: safeInput.hasPaste,
    pasteCount: safeInput.pasteCount,
    pasteEvents: safeInput.pasteEvents,
    hasBlur: safeInput.hasBlur,
    blurCount: safeInput.blurCount,
    blurEvents: safeInput.blurEvents,
  };

  const netWpm = isFiniteNonNegative(safeInput.netWpm)
    ? safeInput.netWpm
    : isFiniteNonNegative(scoringResult.netWpm)
      ? scoringResult.netWpm
      : 0;

  const speedCheck = checkSpeedCeiling(netWpm, batchesOrKeys, options);
  const varianceCheck = checkKeyIntervalVariance(batchesOrKeys);
  const pasteCheck = checkPaste(batchesOrKeys, telemetry);
  const blurCheck = checkBlur(telemetry);
  const firstKeyCheck = checkImpossibleFirstKey(batchesOrKeys, safeInput.raceStartTimeMs);
  const sequenceGapCheck = checkSequenceGap(scoringResult);

  const hardFlags = [];
  if (speedCheck.exceedsNetWpmCeiling) {
    hardFlags.push('SPEED_CEILING_EXCEEDED');
  }
  if (speedCheck.exceedsBurstWindow) {
    hardFlags.push('BURST_WINDOW_SPEED_EXCEEDED');
  }
  if (pasteCheck.triggered) {
    hardFlags.push('PASTE_DETECTED');
  }

  const weightedSignals = [];
  let rawScore = 0;

  if (varianceCheck.triggered) {
    weightedSignals.push('LOW_KEY_INTERVAL_VARIANCE');
    rawScore += varianceCheck.weight;
  }
  if (blurCheck.triggered) {
    weightedSignals.push('TAB_WINDOW_BLUR');
    rawScore += blurCheck.weight;
  }
  if (firstKeyCheck.triggered) {
    weightedSignals.push('IMPOSSIBLE_FIRST_KEY');
    rawScore += firstKeyCheck.weight;
  }
  if (sequenceGapCheck.triggered) {
    weightedSignals.push('SEQUENCE_GAP');
    rawScore += sequenceGapCheck.weight;
  }

  const suspiciousScore = roundToTwo(rawScore);
  const isFlagged = hardFlags.length > 0 || suspiciousScore >= SUSPICIOUS_SCORE_THRESHOLD;
  const reasons = [...hardFlags, ...weightedSignals];

  const duplicateSequences = Array.isArray(scoringResult.sequenceInfo?.duplicateSequences)
    ? [...scoringResult.sequenceInfo.duplicateSequences]
    : Array.isArray(scoringResult.duplicateSequences)
      ? [...scoringResult.duplicateSequences]
      : [];

  return {
    isFlagged,
    suspiciousScore,
    hardFlags,
    weightedSignals,
    reasons,
    details: {
      netWpm: speedCheck.netWpm,
      speedCeilingWpm: speedCheck.speedCeilingWpm,
      maxWindowWpm: speedCheck.maxWindowWpm,
      keyIntervalStdDevMs: varianceCheck.stdDevMs,
      keyCount: varianceCheck.keyCount,
      sameTimestampMaxCount: pasteCheck.sameTimestampMaxCount,
      blurCount: blurCheck.blurCount,
      firstKeyLatencyMs: firstKeyCheck.firstKeyLatencyMs,
      missingSequences: sequenceGapCheck.missingSequences,
      duplicateSequences,
    },
  };
};

module.exports = {
  SIGNAL_WEIGHTS,
  DEFAULT_SPEED_CEILING_WPM,
  BURST_WINDOW_SPEED_CEILING_WPM,
  LOW_VARIANCE_THRESHOLD_MS,
  LOW_VARIANCE_MIN_KEYS,
  PASTE_SAME_TIMESTAMP_THRESHOLD,
  IMPOSSIBLE_FIRST_KEY_MS,
  SUSPICIOUS_SCORE_THRESHOLD,
  extractKeyEvents,
  checkSpeedCeiling,
  checkKeyIntervalVariance,
  checkPaste,
  checkBlur,
  checkImpossibleFirstKey,
  checkSequenceGap,
  evaluateAntiCheat,
};
