import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

const BATCH_FLUSH_INTERVAL_MS = 120;
const BATCH_MAX_SIZE = 15;

function roundToTwo(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 0;
  }
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * Manages client typing buffer, validation, live WPM/accuracy/progress, per-key heatmap stats,
 * and sequenced keystroke batching aligned with backend `scoring.service.js` and `race:keys`.
 */
export function useTyping({
  raceId = null,
  targetText = '',
  startAt = null,
  getServerNow = () => Date.now(),
  isEnabled = false,
  isFinishedExternally = false,
  onBatchReady = null,
  onTelemetry = null,
} = {}) {
  const targetChars = useMemo(
    () => (typeof targetText === 'string' ? Array.from(targetText) : []),
    [targetText]
  );

  const [typedText, setTypedText] = useState('');
  const [totalKeystrokes, setTotalKeystrokes] = useState(0);
  const [correctKeystrokes, setCorrectKeystrokes] = useState(0);
  const [backspaceCount, setBackspaceCount] = useState(0);
  const [keyStats, setKeyStats] = useState({});
  const [hasPaste, setHasPaste] = useState(false);
  const [hasBlur, setHasBlur] = useState(false);
  const [pasteWarning, setPasteWarning] = useState(false);
  const [nowTick, setNowTick] = useState(() => getServerNow());

  const bufferRef = useRef([]);
  const seqRef = useRef(0);
  const pendingKeysRef = useRef([]);
  const hasPasteRef = useRef(false);
  const hasBlurRef = useRef(false);
  const completedRef = useRef(false);
  const finishTimeRef = useRef(null);

  const totalKeystrokesRef = useRef(0);
  const correctKeystrokesRef = useRef(0);
  const backspaceCountRef = useRef(0);
  const keyStatsRef = useRef({});
  const pasteWarnTimerRef = useRef(null);

  const flushBatch = useCallback(() => {
    if (!raceId || pendingKeysRef.current.length === 0) {
      return;
    }

    const keys = pendingKeysRef.current.splice(0, 180);
    const seq = seqRef.current;
    seqRef.current += 1;

    if (typeof onBatchReady === 'function') {
      onBatchReady({
        raceId,
        seq,
        keys,
        hasPaste: hasPasteRef.current,
        hasBlur: hasBlurRef.current,
      });
    }
  }, [onBatchReady, raceId]);

  const reset = useCallback(() => {
    bufferRef.current = [];
    seqRef.current = 0;
    pendingKeysRef.current = [];
    hasPasteRef.current = false;
    hasBlurRef.current = false;
    completedRef.current = false;
    finishTimeRef.current = null;
    totalKeystrokesRef.current = 0;
    correctKeystrokesRef.current = 0;
    backspaceCountRef.current = 0;
    keyStatsRef.current = {};

    setTypedText('');
    setTotalKeystrokes(0);
    setCorrectKeystrokes(0);
    setBackspaceCount(0);
    setKeyStats({});
    setHasPaste(false);
    setHasBlur(false);
    setPasteWarning(false);
    setNowTick(getServerNow());
  }, [getServerNow]);

  useEffect(() => {
    reset();
  }, [raceId, targetText, reset]);

  useEffect(() => {
    if (!isEnabled || isFinishedExternally || completedRef.current) {
      return undefined;
    }

    const intervalId = setInterval(() => {
      flushBatch();
      setNowTick(getServerNow());
    }, BATCH_FLUSH_INTERVAL_MS);

    return () => {
      clearInterval(intervalId);
    };
  }, [flushBatch, getServerNow, isEnabled, isFinishedExternally]);

  useEffect(() => {
    if (!isEnabled || isFinishedExternally || completedRef.current) {
      return undefined;
    }

    const handleWindowBlur = () => {
      hasBlurRef.current = true;
      setHasBlur(true);
      if (raceId && typeof onTelemetry === 'function') {
        onTelemetry({ raceId, hasBlur: true });
      }
    };

    window.addEventListener('blur', handleWindowBlur);
    return () => window.removeEventListener('blur', handleWindowBlur);
  }, [isEnabled, isFinishedExternally, onTelemetry, raceId]);

  useEffect(() => {
    return () => {
      if (pasteWarnTimerRef.current) {
        clearTimeout(pasteWarnTimerRef.current);
      }
    };
  }, []);

  const recordKeyStat = useCallback((expectedChar, typedChar) => {
    if (!expectedChar) return;
    const prevMap = keyStatsRef.current;
    const prevEntry = prevMap[expectedChar] || {
      attempts: 0,
      correct: 0,
      errors: 0,
      mistypedAs: {},
    };

    const isMatch = typedChar === expectedChar;
    const nextMistypedAs = { ...prevEntry.mistypedAs };
    if (!isMatch) {
      nextMistypedAs[typedChar] = (nextMistypedAs[typedChar] || 0) + 1;
    }

    const nextMap = {
      ...prevMap,
      [expectedChar]: {
        attempts: prevEntry.attempts + 1,
        correct: prevEntry.correct + (isMatch ? 1 : 0),
        errors: prevEntry.errors + (isMatch ? 0 : 1),
        mistypedAs: nextMistypedAs,
      },
    };
    keyStatsRef.current = nextMap;
    setKeyStats(nextMap);
  }, []);

  const canAcceptInput = useCallback(() => {
    if (!isEnabled || isFinishedExternally || completedRef.current) {
      return false;
    }
    if (targetChars.length === 0) {
      return false;
    }
    const serverNow = getServerNow();
    if (typeof startAt === 'number' && serverNow < startAt) {
      return false;
    }
    return true;
  }, [getServerNow, isEnabled, isFinishedExternally, startAt, targetChars.length]);

  const applyKeystroke = useCallback(
    (key) => {
      if (!canAcceptInput()) {
        return;
      }

      const timestamp = Math.max(0, Math.round(getServerNow()));

      if (key === 'Backspace') {
        if (bufferRef.current.length === 0) {
          return;
        }
        bufferRef.current.pop();
        backspaceCountRef.current += 1;
        totalKeystrokesRef.current += 1;
        pendingKeysRef.current.push({ k: 'Backspace', t: timestamp });

        setTypedText(bufferRef.current.join(''));
        setBackspaceCount(backspaceCountRef.current);
        setTotalKeystrokes(totalKeystrokesRef.current);

        if (pendingKeysRef.current.length >= BATCH_MAX_SIZE) {
          flushBatch();
        }
        return;
      }

      if (Array.from(key).length !== 1) {
        return;
      }

      // Keep buffer bounded to target length so typos at the end are corrected with Backspace
      if (bufferRef.current.length >= targetChars.length) {
        return;
      }

      const targetIndex = bufferRef.current.length;
      const expectedChar = targetChars[targetIndex];
      const isCorrect = key === expectedChar;

      bufferRef.current.push(key);
      totalKeystrokesRef.current += 1;
      if (isCorrect) {
        correctKeystrokesRef.current += 1;
      }
      recordKeyStat(expectedChar, key);

      pendingKeysRef.current.push({ k: key, t: timestamp });

      const nextTyped = bufferRef.current.join('');
      setTypedText(nextTyped);
      setTotalKeystrokes(totalKeystrokesRef.current);
      setCorrectKeystrokes(correctKeystrokesRef.current);
      setNowTick(timestamp);

      const justFinished = targetChars.length > 0 && nextTyped === targetText;
      if (justFinished) {
        completedRef.current = true;
        finishTimeRef.current = timestamp;
        flushBatch();
      } else if (pendingKeysRef.current.length >= BATCH_MAX_SIZE) {
        flushBatch();
      }
    },
    [canAcceptInput, flushBatch, getServerNow, recordKeyStat, targetChars, targetText]
  );

  const handleKeyDown = useCallback(
    (event) => {
      if (!canAcceptInput()) {
        return;
      }

      if (event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }

      const { key } = event;
      if (key === 'Backspace') {
        event.preventDefault();
        applyKeystroke('Backspace');
        return;
      }

      if (key === ' ' || key === 'Spacebar') {
        event.preventDefault();
        applyKeystroke(' ');
        return;
      }

      if (key && Array.from(key).length === 1) {
        event.preventDefault();
        applyKeystroke(key);
      }
    },
    [applyKeystroke, canAcceptInput]
  );

  /**
   * Fallback for mobile virtual keyboards / IME inputs that do not emit standard `event.key`.
   */
  const handleInputChange = useCallback(
    (event) => {
      if (!canAcceptInput()) {
        return;
      }
      const nextVal = event.target.value || '';
      const currentVal = bufferRef.current.join('');
      if (nextVal === currentVal) {
        return;
      }

      if (nextVal.length < currentVal.length) {
        const diff = currentVal.length - nextVal.length;
        for (let i = 0; i < diff; i += 1) {
          applyKeystroke('Backspace');
        }
        return;
      }

      const appended = nextVal.slice(currentVal.length);
      for (const ch of Array.from(appended)) {
        applyKeystroke(ch);
      }
    },
    [applyKeystroke, canAcceptInput]
  );

  const handlePaste = useCallback(
    (event) => {
      event.preventDefault();
      hasPasteRef.current = true;
      setHasPaste(true);
      setPasteWarning(true);

      if (pasteWarnTimerRef.current) {
        clearTimeout(pasteWarnTimerRef.current);
      }
      pasteWarnTimerRef.current = setTimeout(() => {
        setPasteWarning(false);
      }, 2500);

      if (raceId && typeof onTelemetry === 'function') {
        onTelemetry({ raceId, hasPaste: true });
      }
    },
    [onTelemetry, raceId]
  );

  const typedCharsList = useMemo(() => Array.from(typedText), [typedText]);

  const { uncorrectedErrors, charStates } = useMemo(() => {
    let errors = 0;
    const states = targetChars.map((expectedChar, index) => {
      if (index < typedCharsList.length) {
        const actual = typedCharsList[index];
        if (actual === expectedChar) {
          return 'correct';
        }
        errors += 1;
        return 'incorrect';
      }
      if (index === typedCharsList.length) {
        return 'current';
      }
      return 'upcoming';
    });
    return { uncorrectedErrors: errors, charStates: states };
  }, [targetChars, typedCharsList]);

  const effectiveEndTime = finishTimeRef.current ?? nowTick;
  const elapsedMs =
    typeof startAt === 'number' && effectiveEndTime > startAt
      ? effectiveEndTime - startAt
      : 0;
  const elapsedMinutes = elapsedMs / 60000;

  const grossWpm =
    elapsedMinutes > 0 && typedCharsList.length > 0
      ? roundToTwo(typedCharsList.length / 5 / elapsedMinutes)
      : 0;

  const netWpm =
    elapsedMinutes > 0 && grossWpm > 0
      ? roundToTwo(Math.max(0, grossWpm - uncorrectedErrors / elapsedMinutes))
      : 0;

  const accuracy =
    totalKeystrokes > 0
      ? roundToTwo(Math.min(100, (correctKeystrokes / totalKeystrokes) * 100))
      : 100;

  const progress =
    targetChars.length > 0
      ? roundToTwo(Math.min(100, (typedCharsList.length / targetChars.length) * 100))
      : 0;

  const isCompleted = targetChars.length > 0 && typedText === targetText;

  return {
    typedText,
    cursorIndex: typedCharsList.length,
    charStates,
    grossWpm,
    netWpm,
    accuracy,
    progress,
    elapsedMs,
    errorCount: uncorrectedErrors,
    totalKeystrokes,
    correctKeystrokes,
    backspaceCount,
    isCompleted,
    keyStats,
    hasPaste,
    hasBlur,
    pasteWarning,
    handleKeyDown,
    handleInputChange,
    handlePaste,
    flushBatch,
    reset,
  };
}

export default useTyping;
