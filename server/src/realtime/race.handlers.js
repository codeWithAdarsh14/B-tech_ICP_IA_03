const mongoose = require('mongoose');
const Race = require('../models/Race');
const Room = require('../models/Room');
const Keystroke = require('../models/Keystroke');
const RaceResult = require('../models/RaceResult');
const Flag = require('../models/Flag');
const User = require('../models/User');
const Achievement = require('../models/Achievement');
const { unlockRaceAchievements } = require('../services/achievement.service');
const scoringService = require('../services/scoring.service');
const anticheatService = require('../services/anticheat.service');

const DEFAULT_COUNTDOWN_MS = 5000;
const PROGRESS_BROADCAST_INTERVAL_MS = 100;
const POST_FIRST_FINISHER_LIMIT_MS = 120000;
const MISSING_BATCH_GRACE_MS = 2000;
const MAX_PERSISTENCE_ATTEMPTS = 3;
const MAX_KEYS_PER_BATCH = 200;
const MAX_KEY_LENGTH = 32;

const DEFAULT_PROMPTS = [
  'The quick brown fox jumps over the lazy dog while typing cleanly and accurately.',
  'Consistent rhythm and precision always beat frantic keystrokes in a long race.',
  'Synchronized servers keep every player on the exact same timeline from start to finish.',
];

const activeRaces = new Map();

const pickPromptText = (providedText) => {
  if (typeof providedText === 'string' && providedText.trim().length > 0) {
    return providedText.trim();
  }
  const idx = Math.floor(Math.random() * DEFAULT_PROMPTS.length);
  return DEFAULT_PROMPTS[idx];
};

const normalizeSocketUser = (user) => {
  if (!user || typeof user !== 'object') {
    throw new Error('Authenticated socket.user is required.');
  }
  const rawId = user.id ?? user._id ?? user.userId;
  if (!rawId) {
    throw new Error('Authenticated user id is required.');
  }
  return {
    userId: String(rawId),
    username: String(user.username || user.displayName || 'Player').trim().slice(0, 64) || 'Player',
    isGuest: Boolean(user.isGuest || user.role === 'guest'),
  };
};

const respond = (ack, payload) => {
  if (typeof ack === 'function') {
    ack(payload);
  }
};

const clearRaceTimers = (raceState) => {
  if (!raceState) {
    return;
  }
  if (raceState.countdownTimer) {
    clearTimeout(raceState.countdownTimer);
    raceState.countdownTimer = null;
  }
  if (raceState.progressInterval) {
    clearInterval(raceState.progressInterval);
    raceState.progressInterval = null;
  }
  if (raceState.firstFinisherTimer) {
    clearTimeout(raceState.firstFinisherTimer);
    raceState.firstFinisherTimer = null;
  }
  if (raceState.graceTimer) {
    clearTimeout(raceState.graceTimer);
    raceState.graceTimer = null;
  }
  if (raceState.raceDurationTimer) {
    clearTimeout(raceState.raceDurationTimer);
    raceState.raceDurationTimer = null;
  }
};

const scheduleRaceDurationLimit = (io, raceState) => {
  if (raceState.raceDurationTimer) clearTimeout(raceState.raceDurationTimer);
  raceState.raceDurationTimer = setTimeout(() => {
    raceState.raceDurationTimer = null;
    if (raceState.status === 'racing' && !raceState.finalizing) {
      void scheduleRaceCompletion(io, raceState.raceId, true);
    }
  }, 120000);
};

const clearAllRaceTimers = () => {
  for (const raceState of activeRaces.values()) {
    clearRaceTimers(raceState);
  }
  activeRaces.clear();
};

const sanitizeKeyBatchPayload = (payload) => {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('Invalid key batch payload.');
  }

  const raceId = typeof payload.raceId === 'string' ? payload.raceId.trim() : String(payload.raceId || '').trim();
  if (!raceId) {
    throw new Error('raceId is required.');
  }

  if (!Number.isInteger(payload.seq) || payload.seq < 0) {
    throw new Error('seq must be a non-negative integer.');
  }

  if (!Array.isArray(payload.keys)) {
    throw new Error('keys must be an array.');
  }

  if (payload.keys.length > MAX_KEYS_PER_BATCH) {
    throw new Error(`Batch exceeds maximum of ${MAX_KEYS_PER_BATCH} keys.`);
  }

  const sanitizedKeys = [];
  for (const item of payload.keys) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error('Invalid key event object.');
    }
    if (typeof item.k !== 'string' || item.k.length === 0 || item.k.length > MAX_KEY_LENGTH) {
      throw new Error('Invalid key string.');
    }
    if (typeof item.t !== 'number' || !Number.isFinite(item.t) || item.t < 0) {
      throw new Error('Invalid key timestamp.');
    }
    const cleanKey = { k: item.k, t: item.t };
    if (item.isPaste === true || item.paste === true) {
      cleanKey.isPaste = true;
    }
    sanitizedKeys.push(cleanKey);
  }

  return {
    raceId,
    seq: payload.seq,
    keys: sanitizedKeys,
    hasPaste: Boolean(payload.hasPaste),
    hasBlur: Boolean(payload.hasBlur),
  };
};

const broadcastDirtyProgress = (io, raceState) => {
  if (!io || !raceState || raceState.status === 'finished' || raceState.status === 'finishing') {
    return;
  }

  const changedRacers = [];
  for (const racer of raceState.racers.values()) {
    if (!racer.dirty) {
      continue;
    }
    racer.dirty = false;
    changedRacers.push({
      userId: racer.userId,
      username: racer.username,
      progress: racer.lastProgress.progress,
      typedChars: racer.lastProgress.typedChars,
      netWpm: racer.lastProgress.netWpm,
      accuracy: racer.lastProgress.accuracy,
      isFinished: racer.lastProgress.isFinished,
    });
  }

  if (changedRacers.length > 0) {
    io.to(raceState.roomCode).emit('race:progress', {
      raceId: raceState.raceId,
      serverTime: Date.now(),
      racers: changedRacers,
    });
  }
};

const finalizeRace = async (io, raceId) => {
  const raceState = activeRaces.get(String(raceId));
  if (!raceState || raceState.finalizing || raceState.status === 'finished') {
    return null;
  }

  raceState.finalizing = true;
  raceState.status = 'finishing';
  clearRaceTimers(raceState);

  const now = Date.now();
  const racerEntries = Array.from(raceState.racers.values());

  const scoringInputs = racerEntries.map((racer) => {
    const orderedBatches = Array.from(racer.batches.values()).sort((a, b) => a.seq - b.seq);
    const endTimeMs = racer.finishTimeMs ?? now;
    return {
      racerId: racer.userId,
      batches: orderedBatches,
      startTimeMs: raceState.startAt,
      finishTimeMs: racer.finishTimeMs,
      endTimeMs,
    };
  });

  const rankedScores = scoringService.scoreRace(
    scoringInputs,
    raceState.targetText,
    raceState.startAt
  );

  const persistedResults = [];
  const emittedResults = [];

  for (const scored of rankedScores) {
    const racer = raceState.racers.get(String(scored.racerId));
    const orderedBatches = racer
      ? Array.from(racer.batches.values()).sort((a, b) => a.seq - b.seq)
      : [];

    const antiCheat = anticheatService.evaluateAntiCheat({
      scoringResult: scored,
      batches: orderedBatches,
      raceStartTimeMs: raceState.startAt,
      telemetry: racer ? racer.telemetry : {},
    });

    const finishedAtDate = scored.isFinished && scored.finishTimeMs ? new Date(scored.finishTimeMs) : null;
    const score = scored.isFinished && !antiCheat.isFlagged
      ? Math.max(0, Math.round(scored.netWpm * 10 + scored.accuracy + (scored.placement === 1 ? 100 : scored.placement === 2 ? 50 : scored.placement === 3 ? 25 : 0)))
      : 0;
    const correctCharacters = Math.min(scored.typedChars, scored.correctKeystrokes);
    const incorrectCharacters = Math.max(0, scored.typedChars - correctCharacters);
    const passageKey = raceState.textId ? `text:${raceState.textId}` : `text:${raceState.targetText}`;

    persistedResults.push({
      userId: scored.racerId,
      netWpm: scored.netWpm,
      grossWpm: scored.grossWpm,
      accuracy: scored.accuracy,
      placement: scored.placement,
      finishedAt: finishedAtDate,
      isFlagged: antiCheat.isFlagged,
      suspiciousScore: antiCheat.suspiciousScore,
      flagReasons: antiCheat.reasons,
      score,
      correctCharacters,
      incorrectCharacters,
      passageKey,
      playerName: racer ? racer.username : 'Player',
      isGuest: Boolean(racer && racer.isGuest),
      avatar: null,
      typedCharacters: scored.typedChars,
      wordsCompleted: scored.isFinished ? raceState.targetText.trim().split(/\s+/).filter(Boolean).length : Math.floor(scored.typedChars / 5),
      errorCount: scored.uncorrectedErrors,
      durationMs: scored.durationMs,
      status: scored.isFinished ? 'completed' : 'abandoned',
    });

    emittedResults.push({
      userId: scored.racerId,
      username: racer ? racer.username : 'Player',
      isGuest: racer ? racer.isGuest : false,
      place: scored.placement,
      netWpm: scored.netWpm,
      grossWpm: scored.grossWpm,
      accuracy: scored.accuracy,
      timeMs: scored.durationMs,
      isFinished: scored.isFinished,
      flagged: antiCheat.isFlagged,
      reasons: antiCheat.reasons,
      suspiciousScore: antiCheat.suspiciousScore,
      avatar: null,
      typedCharacters: scored.typedChars,
      totalCharacters: scored.typedChars,
      correctCharacters,
      incorrectCharacters,
      errors: scored.uncorrectedErrors,
      totalErrors: scored.uncorrectedErrors,
      wordsCompleted: Math.floor(correctCharacters / 5),
      completionStatus: scored.isFinished ? 'completed' : 'did-not-finish',
      completedAt: finishedAtDate ? finishedAtDate.toISOString() : null,
      finishTimeMs: scored.finishTimeMs,
      score,
      personalBests: {},
      newAchievements: [],
    });
  }

  try {
    const targetWordsCount = raceState.targetText
      ? raceState.targetText.trim().split(/\s+/).filter(Boolean).length
      : 0;
    const targetCharsCount = raceState.targetText ? raceState.targetText.length : 0;
    const dbRaceId = mongoose.isValidObjectId(String(raceState.raceId))
      ? new mongoose.Types.ObjectId(String(raceState.raceId))
      : raceState.raceId;

    const userObjectIds = racerEntries
      .filter((racer) => !racer.isGuest && mongoose.isValidObjectId(racer.userId))
      .map((racer) => new mongoose.Types.ObjectId(racer.userId));
    const accounts = userObjectIds.length
      ? await User.find({ _id: { $in: userObjectIds } }).select('username avatar').lean()
      : [];
    const accountById = new Map(accounts.map((account) => [String(account._id), account]));

    for (let i = 0; i < rankedScores.length; i += 1) {
      const scored = rankedScores[i];
      const persisted = persistedResults[i];
      const rawUserId = String(scored.racerId);
      const dbUserId = mongoose.isValidObjectId(rawUserId)
        ? new mongoose.Types.ObjectId(rawUserId)
        : rawUserId;

      const racer = raceState.racers.get(rawUserId);
      const account = accountById.get(rawUserId);
      const previous = racer && !racer.isGuest && mongoose.isValidObjectId(rawUserId)
        ? await RaceResult.find({ userId: dbUserId, raceId: { $ne: dbRaceId }, completed: true, isDeleted: { $ne: true }, isFlagged: { $ne: true }, disqualified: { $ne: true } })
            .select('wpm rawWpm accuracy durationMs passageKey score').lean()
        : [];
      const personalBests = {
        netWpm: scored.isFinished && scored.netWpm > Math.max(0, ...previous.map((row) => Number(row.wpm) || 0)),
        rawWpm: scored.isFinished && scored.grossWpm > Math.max(0, ...previous.map((row) => Number(row.rawWpm) || 0)),
        accuracy: scored.isFinished && scored.accuracy > Math.max(0, ...previous.map((row) => Number(row.accuracy) || 0)),
        passageTime: scored.isFinished && scored.durationMs > 0 && scored.durationMs < Math.min(Infinity, ...previous.filter((row) => row.passageKey === persisted.passageKey && row.durationMs > 0).map((row) => row.durationMs)),
        score: scored.isFinished && persisted.score > Math.max(0, ...previous.map((row) => Number(row.score) || 0)),
      };
      const emitted = emittedResults[i];
      emitted.username = (account && account.username) || emitted.username;
      emitted.avatar = account ? account.avatar : null;
      emitted.personalBests = personalBests;
      emitted.isPersonalBest = Object.values(personalBests).some(Boolean);
      emitted.wordsCompleted = scored.isFinished ? targetWordsCount : Math.floor(persisted.correctCharacters / 5);
      persisted.playerName = emitted.username;
      persisted.avatar = emitted.avatar;

      const raceResult = await RaceResult.findOneAndUpdate(
        { raceId: dbRaceId, userId: dbUserId },
        {
          $set: {
            wpm: scored.netWpm,
            rawWpm: scored.grossWpm,
            accuracy: scored.accuracy,
            wordsTyped: scored.isFinished ? targetWordsCount : Math.floor(scored.typedChars / 5),
            charactersTyped: scored.typedChars,
            durationMs: scored.durationMs,
            roomId: raceState.roomId,
            roomCode: raceState.roomCode,
            playerName: emitted.username,
            avatar: emitted.avatar,
            isGuest: Boolean(racer && racer.isGuest),
            textId: raceState.textId || null,
            passageKey: persisted.passageKey,
            placement: scored.placement,
            score: persisted.score,
            typedCharacters: scored.typedChars,
            wordsCompleted: emitted.wordsCompleted,
            correctCharacters: persisted.correctCharacters,
            incorrectCharacters: persisted.incorrectCharacters,
            errorCount: scored.uncorrectedErrors,
            personalBests,
            status: scored.isFinished ? 'completed' : 'abandoned',
            completed: Boolean(scored.isFinished),
            isFlagged: Boolean(persisted.isFlagged),
            disqualified: Boolean(persisted.isFlagged),
            flagReasons: persisted.flagReasons || [],
            finishedAt: persisted.finishedAt,
            completedAt: persisted.finishedAt || new Date(now),
          },
          $setOnInsert: { raceId: dbRaceId, userId: dbUserId },
        },
        { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }
      );

      if (!raceResult) throw new Error('Race result write returned no document');

      if (racer && !racer.isGuest && mongoose.isValidObjectId(rawUserId) && scored.isFinished && !persisted.isFlagged) {
        const newlyUnlocked = await unlockRaceAchievements({
          userId: dbUserId,
          raceId: dbRaceId,
          RaceResult,
          Achievement,
        });
        raceState.unlockedAchievements = raceState.unlockedAchievements || new Map();
        const remembered = raceState.unlockedAchievements.get(rawUserId) || [];
        const merged = new Map([...remembered, ...newlyUnlocked].map((item) => [item.key, item]));
        raceState.unlockedAchievements.set(rawUserId, Array.from(merged.values()));
        emitted.newAchievements = raceState.unlockedAchievements.get(rawUserId);
      }

      if (persisted.isFlagged) {
        await Flag.findOneAndUpdate(
          { raceResultId: raceResult._id },
          {
            $setOnInsert: {
              userId: dbUserId,
              raceId: dbRaceId,
              raceResultId: raceResult._id,
              reason: (persisted.flagReasons && persisted.flagReasons[0]) || 'anti_cheat_flagged',
              severity: persisted.suspiciousScore >= 80 ? 'high' : 'medium',
              status: 'pending',
              details: (persisted.flagReasons || []).join(', ') || 'Flagged by anti-cheat engine',
              metrics: {
                observedWpm: scored.netWpm,
                grossWpm: scored.grossWpm,
                accuracy: scored.accuracy,
                suspiciousScore: persisted.suspiciousScore,
              },
            },
          },
          { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }
        );
      }
    }

    const updatedRace = await Race.findByIdAndUpdate(
      raceState.raceId,
      { status: 'finished', endedAt: new Date(now), results: persistedResults },
      { new: true, runValidators: true }
    );
    if (!updatedRace) throw new Error('Race document was not found during finalization');

    const updatedRoom = await Room.findOneAndUpdate(
      { code: raceState.roomCode },
      { status: 'finished' },
      { new: true, runValidators: true }
    );
    if (!updatedRoom) throw new Error('Room document was not found during finalization');
  } catch (error) {
    raceState.finalizing = false;
    raceState.status = 'finishing';
    raceState.persistenceAttempts = (raceState.persistenceAttempts || 0) + 1;
    const willRetry = raceState.persistenceAttempts < MAX_PERSISTENCE_ATTEMPTS;
    console.error(`[Race] Result persistence failed (${error?.name || 'Error'}).`);

    if (io) {
      io.to(raceState.roomCode).emit('race:persistence:error', {
        raceId: raceState.raceId,
        roomCode: raceState.roomCode,
        code: 'RACE_RESULT_PERSISTENCE_FAILED',
        retrying: willRetry,
      });
    }

    if (willRetry) {
      raceState.graceTimer = setTimeout(() => {
        raceState.graceTimer = null;
        void finalizeRace(io, raceState.raceId);
      }, 500 * raceState.persistenceAttempts);
    } else {
      activeRaces.delete(String(raceState.raceId));
    }
    return null;
  }

  raceState.status = 'finished';

  const resultPayload = {
    raceId: raceState.raceId,
    roomCode: raceState.roomCode,
    endedAt: now,
    results: emittedResults,
  };

  if (io) {
    io.to(raceState.roomCode).emit('race:result', resultPayload);
  }

  if (typeof raceState.onRaceFinished === 'function') {
    try {
      await raceState.onRaceFinished(resultPayload);
    } catch (_err) {
      // Downstream hook errors are isolated from race completion.
    }
  }

  activeRaces.delete(raceState.raceId);
  return resultPayload;
};

const hasAnyMissingSequences = (raceState) => {
  for (const racer of raceState.racers.values()) {
    const orderedBatches = Array.from(racer.batches.values());
    const seqInfo = scoringService.analyzeBatchSequences(orderedBatches);
    if (seqInfo.hasMissingSequences) {
      return true;
    }
  }
  return false;
};

const scheduleRaceCompletion = async (io, raceId, forceImmediateIfComplete = true) => {
  const raceState = activeRaces.get(String(raceId));
  if (!raceState || raceState.finalizing || raceState.status === 'finished') {
    return null;
  }

  if (hasAnyMissingSequences(raceState)) {
    if (!raceState.graceTimer) {
      raceState.status = 'finishing';
      raceState.graceTimer = setTimeout(() => {
        raceState.graceTimer = null;
        return finalizeRace(io, raceState.raceId);
      }, MISSING_BATCH_GRACE_MS);
    }
    return null;
  }

  if (forceImmediateIfComplete) {
    return finalizeRace(io, raceState.raceId);
  }
  return null;
};

const findActiveRaceByRoomCode = (roomCode) => {
  if (!roomCode) {
    return null;
  }
  const normalized = String(roomCode).trim().toUpperCase();
  for (const raceState of activeRaces.values()) {
    if (
      raceState.roomCode === normalized &&
      raceState.status !== 'finished' &&
      !raceState.finalizing
    ) {
      return raceState;
    }
  }
  return null;
};

const getActiveRaceSnapshotForRoom = (roomCode) => {
  const raceState = findActiveRaceByRoomCode(roomCode);
  if (!raceState) {
    return null;
  }

  return {
    raceStart: {
      raceId: raceState.raceId,
      roomCode: raceState.roomCode,
      targetText: raceState.targetText,
      startAt: raceState.startAt,
      countdownMs: raceState.countdownMs ?? DEFAULT_COUNTDOWN_MS,
      serverTime: Date.now(),
    },
    raceProgress: {
      raceId: raceState.raceId,
      serverTime: Date.now(),
      racers: Array.from(raceState.racers.values()).map((racer) => ({
        userId: racer.userId,
        username: racer.username,
        progress: racer.lastProgress.progress,
        typedChars: racer.lastProgress.typedChars,
        netWpm: racer.lastProgress.netWpm,
        accuracy: racer.lastProgress.accuracy,
        isFinished: racer.lastProgress.isFinished,
      })),
    },
  };
};

const cancelCountdownForRoom = async (
  io,
  roomCode,
  reason = 'Countdown cancelled because a player disconnected.'
) => {
  const raceState = findActiveRaceByRoomCode(roomCode);
  if (!raceState || raceState.status !== 'countdown') {
    return false;
  }

  raceState.status = 'cancelled';
  clearRaceTimers(raceState);
  activeRaces.delete(raceState.raceId);

  try {
    await Race.findByIdAndUpdate(raceState.raceId, {
      status: 'cancelled',
      endedAt: new Date(),
    });
    await Room.findOneAndUpdate(
      { code: raceState.roomCode },
      { status: 'waiting', currentRaceId: null }
    );
  } catch (_err) {
    // Non-fatal persistence cleanup failure.
  }

  if (io) {
    io.to(raceState.roomCode).emit('race:cancelled', {
      raceId: raceState.raceId,
      roomCode: raceState.roomCode,
      reason,
      serverTime: Date.now(),
    });
  }

  return true;
};

const startRaceForRoom = async (io, roomState, options = {}) => {
  if (!roomState || !roomState.code || !Array.isArray(roomState.racers) || roomState.racers.length === 0) {
    throw new Error('Valid roomState with at least one racer is required.');
  }

  const existingRace = findActiveRaceByRoomCode(roomState.code);
  if (existingRace) {
    return {
      raceId: existingRace.raceId,
      roomCode: existingRace.roomCode,
      targetText: existingRace.targetText,
      startAt: existingRace.startAt,
      countdownMs: existingRace.countdownMs ?? DEFAULT_COUNTDOWN_MS,
    };
  }

  const countdownMs =
    typeof options.countdownMs === 'number' && Number.isFinite(options.countdownMs) && options.countdownMs >= 0
      ? options.countdownMs
      : DEFAULT_COUNTDOWN_MS;

  const targetText = pickPromptText(options.targetText);
  const startAt = Date.now() + countdownMs;

  const raceDoc = await Race.create({
    roomId: roomState.roomId,
    targetText,
    textId: options.textId || null,
    status: countdownMs === 0 ? 'racing' : 'countdown',
    startedAt: new Date(startAt),
    durationLimitSeconds: 120,
    results: [],
  });

  await Room.findOneAndUpdate(
    { code: roomState.code },
    {
      status: countdownMs === 0 ? 'racing' : 'countdown',
      currentRaceId: raceDoc._id,
    }
  );

  const raceId = String(raceDoc._id);
  const racersMap = new Map();

  for (const r of roomState.racers) {
    const uid = String(r.userId);
    racersMap.set(uid, {
      userId: uid,
      username: String(r.username || 'Player'),
      isGuest: Boolean(r.isGuest),
      batches: new Map(),
      telemetry: {
        hasPaste: false,
        pasteCount: 0,
        hasBlur: false,
        blurCount: 0,
      },
      lastProgress: {
        progress: 0,
        typedChars: 0,
        netWpm: 0,
        accuracy: 0,
        isFinished: false,
      },
      dirty: false,
      isFinished: false,
      finishTimeMs: null,
    });
  }

  const raceState = {
    raceId,
    roomId: String(roomState.roomId),
    roomCode: roomState.code,
    targetText,
    textId: options.textId || null,
    startAt,
    countdownMs,
    status: countdownMs === 0 ? 'racing' : 'countdown',
    racers: racersMap,
    countdownTimer: null,
    progressInterval: null,
    firstFinisherTimer: null,
    graceTimer: null,
    raceDurationTimer: null,
    finalizing: false,
    onRaceFinished: options.onRaceFinished || null,
  };

  activeRaces.set(raceId, raceState);

  if (countdownMs > 0) {
    raceState.countdownTimer = setTimeout(async () => {
      raceState.countdownTimer = null;
      if (raceState.status !== 'countdown') {
        return;
      }
      raceState.status = 'racing';
      scheduleRaceDurationLimit(io, raceState);
      try {
        await Race.findByIdAndUpdate(raceId, { status: 'racing' });
        await Room.findOneAndUpdate({ code: raceState.roomCode }, { status: 'racing' });
      } catch (_err) {
        // Non-fatal status sync failure.
      }
    }, countdownMs);
  }

  if (countdownMs === 0) scheduleRaceDurationLimit(io, raceState);

  raceState.progressInterval = setInterval(() => {
    broadcastDirtyProgress(io, raceState);
  }, PROGRESS_BROADCAST_INTERVAL_MS);

  if (io) {
    io.to(roomState.code).emit('race:start', {
      raceId,
      roomCode: roomState.code,
      targetText,
      startAt,
      countdownMs,
      serverTime: Date.now(),
    });
  }

  return {
    raceId,
    roomCode: roomState.code,
    targetText,
    startAt,
    countdownMs,
  };
};

const handleKeyBatch = async (io, user, payload, ack) => {
  try {
    const actor = normalizeSocketUser(user);
    const clean = sanitizeKeyBatchPayload(payload);
    const raceState = activeRaces.get(clean.raceId);

    if (!raceState) {
      throw new Error('Active race not found.');
    }

    if (raceState.status === 'finished' || raceState.status === 'finishing' || raceState.finalizing) {
      throw new Error('Race has already finished.');
    }

    if (raceState.status === 'countdown' && Date.now() < raceState.startAt) {
      throw new Error('Race has not started yet.');
    }

    const racer = raceState.racers.get(actor.userId);
    if (!racer) {
      throw new Error('User is not a participant in this race.');
    }

    if (racer.batches.has(clean.seq)) {
      respond(ack, { ok: false, duplicate: true, error: 'Duplicate batch sequence.' });
      return { ok: false, duplicate: true };
    }

    if (clean.hasPaste) {
      racer.telemetry.hasPaste = true;
      racer.telemetry.pasteCount += 1;
    }
    if (clean.hasBlur) {
      racer.telemetry.hasBlur = true;
      racer.telemetry.blurCount += 1;
    }

    const persistedKeys = clean.keys.map((item) => ({ k: item.k, t: item.t }));

    try {
      await Keystroke.create({
        raceId: raceState.raceId,
        userId: actor.userId,
        seq: clean.seq,
        keys: persistedKeys,
      });
    } catch (err) {
      if (err && err.code === 11000) {
        respond(ack, { ok: false, duplicate: true, error: 'Duplicate batch sequence.' });
        return { ok: false, duplicate: true };
      }
      throw err;
    }

    racer.batches.set(clean.seq, {
      seq: clean.seq,
      keys: clean.keys,
    });

    const now = Date.now();
    const orderedBatches = Array.from(racer.batches.values()).sort((a, b) => a.seq - b.seq);
    const scored = scoringService.scoreRacer(
      {
        racerId: actor.userId,
        batches: orderedBatches,
        startTimeMs: raceState.startAt,
        endTimeMs: racer.finishTimeMs ?? now,
        finishTimeMs: racer.finishTimeMs,
      },
      raceState.targetText,
      raceState.startAt
    );

    if (scored.isFinished && !racer.isFinished) {
      racer.isFinished = true;
      racer.finishTimeMs = now;
    }

    const nextProgress = {
      progress: scored.progress,
      typedChars: scored.typedChars,
      netWpm: scored.netWpm,
      accuracy: scored.accuracy,
      isFinished: racer.isFinished,
    };

    if (
      nextProgress.progress !== racer.lastProgress.progress ||
      nextProgress.typedChars !== racer.lastProgress.typedChars ||
      nextProgress.netWpm !== racer.lastProgress.netWpm ||
      nextProgress.accuracy !== racer.lastProgress.accuracy ||
      nextProgress.isFinished !== racer.lastProgress.isFinished
    ) {
      racer.lastProgress = nextProgress;
      racer.dirty = true;
    }

    if (racer.isFinished) {
      if (!raceState.firstFinisherTimer) {
        raceState.firstFinisherTimer = setTimeout(() => {
          raceState.firstFinisherTimer = null;
          scheduleRaceCompletion(io, raceState.raceId, true);
        }, POST_FIRST_FINISHER_LIMIT_MS);
      }

      const allFinished = Array.from(raceState.racers.values()).every((entry) => entry.isFinished);
      if (allFinished) {
        await scheduleRaceCompletion(io, raceState.raceId, true);
      }
    }

    respond(ack, { ok: true, seq: clean.seq, progress: racer.lastProgress });
    return { ok: true, seq: clean.seq, progress: racer.lastProgress };
  } catch (err) {
    respond(ack, { ok: false, error: err.message });
    return { ok: false, error: err.message };
  }
};

const registerRaceHandlers = (io, socket, options = {}) => {
  socket.on('time:ping', (payload = {}) => {
    socket.emit('time:pong', {
      clientSendTime: payload && payload.clientSendTime !== undefined ? payload.clientSendTime : null,
      serverTime: Date.now(),
    });
  });

  socket.on('race:keys', async (payload, ack) => {
    await handleKeyBatch(io, socket.user, payload, ack);
  });

  socket.on('race:telemetry', (payload = {}) => {
    if (!socket.user || !payload || typeof payload !== 'object') {
      return;
    }
    try {
      const actor = normalizeSocketUser(socket.user);
      const raceState = activeRaces.get(String(payload.raceId || '').trim());
      if (!raceState || raceState.status === 'finished' || raceState.status === 'finishing' || raceState.finalizing) {
        return;
      }
      const racer = raceState.racers.get(actor.userId);
      if (!racer) {
        return;
      }
      if (payload.hasBlur) {
        racer.telemetry.hasBlur = true;
        racer.telemetry.blurCount += 1;
      }
      if (payload.hasPaste) {
        racer.telemetry.hasPaste = true;
        racer.telemetry.pasteCount += 1;
      }
    } catch (_err) {
      return;
    }
  });
};

module.exports = {
  DEFAULT_COUNTDOWN_MS,
  PROGRESS_BROADCAST_INTERVAL_MS,
  POST_FIRST_FINISHER_LIMIT_MS,
  MISSING_BATCH_GRACE_MS,
  MAX_KEYS_PER_BATCH,
  activeRaces,
  clearAllRaceTimers,
  sanitizeKeyBatchPayload,
  startRaceForRoom,
  cancelCountdownForRoom,
  findActiveRaceByRoomCode,
  getActiveRaceSnapshotForRoom,
  handleKeyBatch,
  finalizeRace,
  registerRaceHandlers,
};
