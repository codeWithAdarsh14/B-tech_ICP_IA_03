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

const isValidBatch = (batch) => {
  return (
    batch !== null &&
    typeof batch === 'object' &&
    !Array.isArray(batch) &&
    Number.isInteger(batch.seq) &&
    batch.seq >= 0 &&
    Array.isArray(batch.keys)
  );
};

const isValidKeyEvent = (event) => {
  return (
    event !== null &&
    typeof event === 'object' &&
    !Array.isArray(event) &&
    typeof event.k === 'string' &&
    event.k.length > 0
  );
};

const sanitizeTimestamp = (ts) => {
  return isFiniteNonNegative(ts) ? ts : null;
};

const analyzeBatchSequences = (batchesOrKeys) => {
  if (!Array.isArray(batchesOrKeys) || batchesOrKeys.length === 0) {
    return {
      isBatched: false,
      receivedSequences: [],
      missingSequences: [],
      duplicateSequences: [],
      hasMissingSequences: false,
      lowestSeq: null,
      highestSeq: null,
      invalidBatchCount: 0,
    };
  }

  const looksLikeBatches = batchesOrKeys.some(
    (item) => item !== null && typeof item === 'object' && !Array.isArray(item) && ('seq' in item || 'keys' in item)
  );

  if (!looksLikeBatches) {
    return {
      isBatched: false,
      receivedSequences: [],
      missingSequences: [],
      duplicateSequences: [],
      hasMissingSequences: false,
      lowestSeq: null,
      highestSeq: null,
      invalidBatchCount: 0,
    };
  }

  const seenSeq = new Set();
  const duplicateSet = new Set();
  let invalidBatchCount = 0;

  for (const batch of batchesOrKeys) {
    if (!isValidBatch(batch)) {
      invalidBatchCount += 1;
      continue;
    }
    if (seenSeq.has(batch.seq)) {
      duplicateSet.add(batch.seq);
      continue;
    }
    seenSeq.add(batch.seq);
  }

  const receivedSequences = Array.from(seenSeq).sort((a, b) => a - b);
  const duplicateSequences = Array.from(duplicateSet).sort((a, b) => a - b);
  const lowestSeq = receivedSequences.length > 0 ? receivedSequences[0] : null;
  const highestSeq =
    receivedSequences.length > 0 ? receivedSequences[receivedSequences.length - 1] : null;

  const missingSequences = [];
  if (highestSeq !== null) {
    for (let seq = 0; seq <= highestSeq; seq += 1) {
      if (!seenSeq.has(seq)) {
        missingSequences.push(seq);
      }
    }
  }

  return {
    isBatched: true,
    receivedSequences,
    missingSequences,
    duplicateSequences,
    hasMissingSequences: missingSequences.length > 0,
    lowestSeq,
    highestSeq,
    invalidBatchCount,
  };
};

const extractOrderedKeystrokes = (batchesOrKeys) => {
  if (!Array.isArray(batchesOrKeys) || batchesOrKeys.length === 0) {
    return [];
  }

  const looksLikeBatches = batchesOrKeys.some(
    (item) => item !== null && typeof item === 'object' && !Array.isArray(item) && ('seq' in item || 'keys' in item)
  );

  if (!looksLikeBatches) {
    return batchesOrKeys
      .filter(isValidKeyEvent)
      .map((event) => ({
        k: event.k,
        t: sanitizeTimestamp(event.t),
        seq: null,
      }));
  }

  const seenSeq = new Set();
  const validBatches = [];

  for (const batch of batchesOrKeys) {
    if (!isValidBatch(batch) || seenSeq.has(batch.seq)) {
      continue;
    }
    seenSeq.add(batch.seq);
    validBatches.push(batch);
  }

  validBatches.sort((a, b) => a.seq - b.seq);

  const ordered = [];
  for (const batch of validBatches) {
    for (const event of batch.keys) {
      if (!isValidKeyEvent(event)) {
        continue;
      }
      ordered.push({
        k: event.k,
        t: sanitizeTimestamp(event.t),
        seq: batch.seq,
      });
    }
  }

  return ordered;
};

const reconstructTypedInput = (batchesOrKeys, targetText = '') => {
  const safeTarget = typeof targetText === 'string' ? targetText : '';
  const targetChars = Array.from(safeTarget);
  const sequenceInfo = analyzeBatchSequences(batchesOrKeys);
  const orderedKeys = extractOrderedKeystrokes(batchesOrKeys);
  const buffer = [];

  let totalKeystrokes = 0;
  let totalPrintableChars = 0;
  let correctKeystrokes = 0;
  let backspaceCount = 0;

  for (const event of orderedKeys) {
    const key = event.k;

    if (key === 'Backspace' || key === '\b') {
      backspaceCount += 1;
      totalKeystrokes += 1;
      if (buffer.length > 0) {
        buffer.pop();
      }
      continue;
    }

    if (Array.from(key).length !== 1) {
      continue;
    }

    const targetIndex = buffer.length;
    totalKeystrokes += 1;
    totalPrintableChars += 1;
    if (targetIndex < targetChars.length && key === targetChars[targetIndex]) {
      correctKeystrokes += 1;
    }
    buffer.push(key);
  }

  const typedText = buffer.join('');
  const typedChars = buffer.length;

  let uncorrectedErrors = 0;
  for (let i = 0; i < typedChars; i += 1) {
    if (i >= targetChars.length || buffer[i] !== targetChars[i]) {
      uncorrectedErrors += 1;
    }
  }

  const isFinished = targetChars.length > 0 && typedText === safeTarget;
  const progress =
    targetChars.length > 0
      ? roundToTwo(Math.min(100, (typedChars / targetChars.length) * 100))
      : 0;

  return {
    typedText,
    typedChars,
    totalPrintableChars,
    totalKeystrokes,
    correctKeystrokes,
    backspaceCount,
    uncorrectedErrors,
    progress,
    isFinished,
    orderedKeyCount: orderedKeys.length,
    sequenceInfo,
  };
};

const calculateGrossWpm = (typedChars, durationMs) => {
  if (!isFiniteNonNegative(typedChars) || typedChars === 0) {
    return 0;
  }
  if (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || durationMs <= 0) {
    return 0;
  }

  const minutes = durationMs / 60000;
  if (minutes <= 0 || !Number.isFinite(minutes)) {
    return 0;
  }

  return roundToTwo((typedChars / 5) / minutes);
};

const calculateNetWpm = (grossWpm, uncorrectedErrors, durationMs) => {
  if (!isFiniteNonNegative(grossWpm) || grossWpm === 0) {
    return 0;
  }
  if (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || durationMs <= 0) {
    return 0;
  }

  const minutes = durationMs / 60000;
  if (minutes <= 0 || !Number.isFinite(minutes)) {
    return 0;
  }

  const safeErrors = isFiniteNonNegative(uncorrectedErrors) ? uncorrectedErrors : 0;
  return roundToTwo(Math.max(0, grossWpm - safeErrors / minutes));
};

const calculateAccuracy = (correctKeystrokes, totalKeystrokes) => {
  if (
    typeof totalKeystrokes !== 'number' ||
    !Number.isFinite(totalKeystrokes) ||
    totalKeystrokes <= 0 ||
    typeof correctKeystrokes !== 'number' ||
    !Number.isFinite(correctKeystrokes)
  ) {
    return 0;
  }

  const boundedCorrect = Math.max(0, Math.min(correctKeystrokes, totalKeystrokes));
  const rawAccuracy = (boundedCorrect / totalKeystrokes) * 100;
  return roundToTwo(Math.max(0, Math.min(100, rawAccuracy)));
};

const resolveDurationMs = (racerInput, raceStartTimeMs) => {
  if (isFiniteNonNegative(racerInput.durationMs)) {
    return racerInput.durationMs;
  }

  const start = isFiniteNonNegative(racerInput.startTimeMs)
    ? racerInput.startTimeMs
    : isFiniteNonNegative(raceStartTimeMs)
      ? raceStartTimeMs
      : null;

  const end = isFiniteNonNegative(racerInput.finishTimeMs)
    ? racerInput.finishTimeMs
    : isFiniteNonNegative(racerInput.endTimeMs)
      ? racerInput.endTimeMs
      : null;

  if (start !== null && end !== null && end >= start) {
    return end - start;
  }

  return 0;
};

const scoreRacer = (racerInput, targetText = '', raceStartTimeMs = 0) => {
  const safeInput =
    racerInput !== null && typeof racerInput === 'object' && !Array.isArray(racerInput)
      ? racerInput
      : {};

  const reconstruction = reconstructTypedInput(safeInput.batches ?? safeInput.keys, targetText);
  const durationMs = resolveDurationMs(safeInput, raceStartTimeMs);

  const grossWpm = calculateGrossWpm(reconstruction.typedChars, durationMs);
  const netWpm = calculateNetWpm(grossWpm, reconstruction.uncorrectedErrors, durationMs);
  const accuracy = calculateAccuracy(
    reconstruction.correctKeystrokes,
    reconstruction.totalKeystrokes
  );

  return {
    racerId: safeInput.racerId ?? null,
    typedText: reconstruction.typedText,
    typedChars: reconstruction.typedChars,
    totalPrintableChars: reconstruction.totalPrintableChars,
    totalKeystrokes: reconstruction.totalKeystrokes,
    correctKeystrokes: reconstruction.correctKeystrokes,
    backspaceCount: reconstruction.backspaceCount,
    uncorrectedErrors: reconstruction.uncorrectedErrors,
    progress: reconstruction.progress,
    isFinished: reconstruction.isFinished,
    durationMs,
    finishTimeMs: isFiniteNonNegative(safeInput.finishTimeMs) ? safeInput.finishTimeMs : null,
    grossWpm,
    netWpm,
    accuracy,
    hasMissingSequences: reconstruction.sequenceInfo.hasMissingSequences,
    missingSequences: reconstruction.sequenceInfo.missingSequences,
    sequenceInfo: reconstruction.sequenceInfo,
  };
};

const resolveCompletionTime = (result) => {
  if (isFiniteNonNegative(result.finishTimeMs)) {
    return result.finishTimeMs;
  }
  if (isFiniteNonNegative(result.durationMs)) {
    return result.durationMs;
  }
  return Number.POSITIVE_INFINITY;
};

const compareRacerResults = (a, b) => {
  const aFinished = Boolean(a.isFinished);
  const bFinished = Boolean(b.isFinished);

  if (aFinished !== bFinished) {
    return aFinished ? -1 : 1;
  }

  if (aFinished && bFinished) {
    const aTime = resolveCompletionTime(a);
    const bTime = resolveCompletionTime(b);
    if (aTime !== bTime) {
      return aTime - bTime;
    }
    const aNet = isFiniteNonNegative(a.netWpm) ? a.netWpm : 0;
    const bNet = isFiniteNonNegative(b.netWpm) ? b.netWpm : 0;
    if (bNet !== aNet) {
      return bNet - aNet;
    }
    const aAcc = isFiniteNonNegative(a.accuracy) ? a.accuracy : 0;
    const bAcc = isFiniteNonNegative(b.accuracy) ? b.accuracy : 0;
    if (bAcc !== aAcc) {
      return bAcc - aAcc;
    }
    const aGross = isFiniteNonNegative(a.grossWpm) ? a.grossWpm : 0;
    const bGross = isFiniteNonNegative(b.grossWpm) ? b.grossWpm : 0;
    if (bGross !== aGross) {
      return bGross - aGross;
    }
  } else {
    const aProg = isFiniteNonNegative(a.progress) ? a.progress : 0;
    const bProg = isFiniteNonNegative(b.progress) ? b.progress : 0;
    if (bProg !== aProg) {
      return bProg - aProg;
    }
    const aNet = isFiniteNonNegative(a.netWpm) ? a.netWpm : 0;
    const bNet = isFiniteNonNegative(b.netWpm) ? b.netWpm : 0;
    if (bNet !== aNet) {
      return bNet - aNet;
    }
    const aAcc = isFiniteNonNegative(a.accuracy) ? a.accuracy : 0;
    const bAcc = isFiniteNonNegative(b.accuracy) ? b.accuracy : 0;
    if (bAcc !== aAcc) {
      return bAcc - aAcc;
    }
  }

  return String(a.racerId ?? '').localeCompare(String(b.racerId ?? ''));
};

const rankRacers = (racerResults) => {
  if (!Array.isArray(racerResults) || racerResults.length === 0) {
    return [];
  }

  const validResults = racerResults
    .filter((result) => result !== null && typeof result === 'object' && !Array.isArray(result))
    .map((result) => ({ ...result }));

  validResults.sort(compareRacerResults);

  let place = 0;
  return validResults.map((result, index) => {
    const previous = validResults[index - 1];
    const tied = previous && Boolean(previous.isFinished) === Boolean(result.isFinished) &&
      (result.isFinished
        ? resolveCompletionTime(previous) === resolveCompletionTime(result) && previous.netWpm === result.netWpm && previous.accuracy === result.accuracy && previous.grossWpm === result.grossWpm
        : previous.progress === result.progress && previous.netWpm === result.netWpm && previous.accuracy === result.accuracy);
    if (!tied) place = index + 1;
    return { ...result, placement: place };
  });
};

const scoreRace = (racers, targetText = '', raceStartTimeMs = 0) => {
  if (!Array.isArray(racers) || racers.length === 0) {
    return [];
  }

  const scored = racers.map((racer) => scoreRacer(racer, targetText, raceStartTimeMs));
  return rankRacers(scored);
};

module.exports = {
  analyzeBatchSequences,
  extractOrderedKeystrokes,
  reconstructTypedInput,
  calculateGrossWpm,
  calculateNetWpm,
  calculateAccuracy,
  scoreRacer,
  rankRacers,
  scoreRace,
};
