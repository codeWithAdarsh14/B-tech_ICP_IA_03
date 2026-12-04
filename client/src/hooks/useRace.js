import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { connectSocket, emitWithAck, socket } from '../socket';
import { useClockSync } from './useClockSync';

const COUNTDOWN_TICK_MS = 50;

function extractUserId(user) {
  if (!user || typeof user !== 'object') return null;
  const raw = user.userId ?? user.id ?? user._id ?? user.guestId;
  return raw ? String(raw) : null;
}

/**
 * Orchestrates Socket.IO connection state, room lifecycle (`room:*`),
 * clock synchronization, live racer progress (`race:progress`), and results (`race:result`).
 */
export function useRace({ user = null, autoConnect = false } = {}) {
  const currentUserId = useMemo(() => extractUserId(user), [user]);

  const [connectionStatus, setConnectionStatus] = useState(
    socket.connected ? 'connected' : 'disconnected'
  );
  const [socketError, setSocketError] = useState(null);
  const [room, setRoom] = useState(null);
  const [race, setRace] = useState(null);
  const [racePhase, setRacePhase] = useState('idle'); // 'idle' | 'lobby' | 'countdown' | 'racing' | 'finished'
  const [countdownMsLeft, setCountdownMsLeft] = useState(0);
  const [goBannerActive, setGoBannerActive] = useState(false);
  const [progressByUser, setProgressByUser] = useState({});
  const [resultsPayload, setResultsPayload] = useState(null);
  const [isJoiningRoom, setIsJoiningRoom] = useState(false);
  const [isTogglingReady, setIsTogglingReady] = useState(false);

  const pendingBatchesRef = useRef([]);
  const flushingQueueRef = useRef(false);
  const activeRaceIdRef = useRef(null);
  const goBannerTimerRef = useRef(null);

  const {
    offsetMs,
    rttMs,
    isSynced,
    getServerNow,
    syncNow,
    seedFromServerTime,
  } = useClockSync({ enabled: true });

  useEffect(() => {
    activeRaceIdRef.current = race ? race.raceId : null;
  }, [race]);

  const flushPendingBatches = useCallback(async () => {
    if (flushingQueueRef.current || !socket.connected || pendingBatchesRef.current.length === 0) {
      return;
    }

    flushingQueueRef.current = true;
    try {
      while (pendingBatchesRef.current.length > 0 && socket.connected) {
        const nextBatch = pendingBatchesRef.current[0];
        if (activeRaceIdRef.current && nextBatch.raceId !== activeRaceIdRef.current) {
          pendingBatchesRef.current.shift();
          continue;
        }

        try {
          await emitWithAck('race:keys', nextBatch, 5000);
          pendingBatchesRef.current.shift();
        } catch (err) {
          if (err && err.ack && err.ack.duplicate) {
            pendingBatchesRef.current.shift();
            continue;
          }
          // Stop retrying if socket disconnected or race ended
          if (!socket.connected || (err && /finished|not found/i.test(err.message || ''))) {
            if (err && /finished|not found/i.test(err.message || '')) {
              pendingBatchesRef.current.shift();
            }
            break;
          }
          break;
        }
      }
    } finally {
      flushingQueueRef.current = false;
    }
  }, []);

  useEffect(() => {
    if (autoConnect && currentUserId) {
      setConnectionStatus(socket.connected ? 'connected' : 'connecting');
      connectSocket();
    }
  }, [autoConnect, currentUserId]);

  useEffect(() => {
    const handleConnect = () => {
      setConnectionStatus('connected');
      setSocketError(null);
      flushPendingBatches();
    };

    const handleDisconnect = (reason) => {
      if (reason === 'io client disconnect') {
        setConnectionStatus('disconnected');
      } else {
        setConnectionStatus('reconnecting');
      }
    };

    const handleConnectError = (err) => {
      setConnectionStatus('disconnected');
      setSocketError(err?.message || 'Unable to connect to race server.');
    };

    const handleReconnectAttempt = () => {
      setConnectionStatus('reconnecting');
    };

    const handleReconnect = () => {
      setConnectionStatus('connected');
      setSocketError(null);
      flushPendingBatches();
    };

    const handleReconnectFailed = () => {
      setConnectionStatus('disconnected');
      setSocketError('Lost connection to the race server. Please retry.');
    };

    const handleRoomState = (roomState) => {
      if (!roomState || typeof roomState !== 'object') {
        return;
      }
      setRoom(roomState);
      setSocketError(null);

      setProgressByUser((prev) => {
        const next = { ...prev };
        for (const r of roomState.racers || []) {
          const uid = String(r.userId);
          if (!next[uid]) {
            next[uid] = {
              userId: uid,
              username: r.username,
              progress: 0,
              typedChars: 0,
              netWpm: 0,
              accuracy: 100,
              isFinished: false,
            };
          } else {
            next[uid] = { ...next[uid], username: r.username };
          }
        }
        return next;
      });

      if (roomState.status === 'waiting' || roomState.status === 'ready') {
        setRacePhase((prevPhase) => {
          if (prevPhase === 'finished') {
            setRace(null);
            setResultsPayload(null);
            setProgressByUser({});
            setCountdownMsLeft(0);
            return 'lobby';
          }
          if (prevPhase === 'countdown') {
            setRace(null);
            setCountdownMsLeft(0);
            return 'lobby';
          }
          return prevPhase === 'idle' || prevPhase === 'lobby' ? 'lobby' : prevPhase;
        });
      }
    };

    const handleRaceCancelled = (payload = {}) => {
      pendingBatchesRef.current = [];
      setRace(null);
      setCountdownMsLeft(0);
      setGoBannerActive(false);
      setRacePhase('lobby');
      if (payload && payload.reason) {
        setSocketError(payload.reason);
      }
    };

    const handleRaceStart = (payload = {}) => {
      if (!payload.raceId || !payload.targetText) {
        return;
      }

      if (typeof payload.serverTime === 'number') {
        seedFromServerTime(payload.serverTime);
      }

      pendingBatchesRef.current = [];
      setResultsPayload(null);
      setSocketError(null);
      setRace({
        raceId: String(payload.raceId),
        roomCode: payload.roomCode || null,
        targetText: payload.targetText,
        startAt: payload.startAt,
        serverTime: payload.serverTime,
      });

      setProgressByUser((prev) => {
        const resetMap = {};
        Object.entries(prev).forEach(([uid, entry]) => {
          resetMap[uid] = {
            ...entry,
            progress: 0,
            typedChars: 0,
            netWpm: 0,
            accuracy: 100,
            isFinished: false,
          };
        });
        return resetMap;
      });

      const serverNow = getServerNow();
      const remaining = typeof payload.startAt === 'number' ? payload.startAt - serverNow : 0;
      if (remaining > 0) {
        setCountdownMsLeft(remaining);
        setRacePhase('countdown');
      } else {
        setCountdownMsLeft(0);
        setRacePhase('racing');
      }
    };

    const handleRaceProgress = (payload = {}) => {
      if (!payload || !Array.isArray(payload.racers)) {
        return;
      }
      if (activeRaceIdRef.current && payload.raceId && payload.raceId !== activeRaceIdRef.current) {
        return;
      }

      setProgressByUser((prev) => {
        const next = { ...prev };
        for (const r of payload.racers) {
          const uid = String(r.userId);
          next[uid] = {
            userId: uid,
            username: r.username || prev[uid]?.username || 'Player',
            progress: typeof r.progress === 'number' ? r.progress : 0,
            typedChars: typeof r.typedChars === 'number' ? r.typedChars : 0,
            netWpm: typeof r.netWpm === 'number' ? r.netWpm : 0,
            accuracy: typeof r.accuracy === 'number' ? r.accuracy : 100,
            isFinished: Boolean(r.isFinished),
          };
        }
        return next;
      });
    };

    const handleRaceResult = (payload = {}) => {
      if (!payload || !Array.isArray(payload.results)) {
        return;
      }
      if (activeRaceIdRef.current && payload.raceId && payload.raceId !== activeRaceIdRef.current) {
        return;
      }

      pendingBatchesRef.current = [];
      setSocketError(null);
      setResultsPayload(payload);
      setRacePhase('finished');
      setCountdownMsLeft(0);

      setProgressByUser((prev) => {
        const next = { ...prev };
        for (const r of payload.results) {
          const uid = String(r.userId);
          next[uid] = {
            ...(next[uid] || {}),
            userId: uid,
            username: r.username || next[uid]?.username || 'Player',
            progress: r.isFinished ? 100 : next[uid]?.progress ?? 0,
            netWpm: r.netWpm ?? next[uid]?.netWpm ?? 0,
            accuracy: r.accuracy ?? next[uid]?.accuracy ?? 0,
            isFinished: Boolean(r.isFinished),
            place: r.place,
          };
        }
        return next;
      });
    };

    const handleRacePersistenceError = (payload = {}) => {
      if (activeRaceIdRef.current && payload.raceId && payload.raceId !== activeRaceIdRef.current) {
        return;
      }
      setSocketError(
        payload.retrying
          ? 'Race results could not be saved yet. The server is retrying.'
          : 'Race results could not be saved. Please contact an administrator before leaving.'
      );
    };

    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);
    socket.on('connect_error', handleConnectError);
    socket.on('room:state', handleRoomState);
    socket.on('race:start', handleRaceStart);
    socket.on('race:cancelled', handleRaceCancelled);
    socket.on('race:progress', handleRaceProgress);
    socket.on('race:result', handleRaceResult);
    socket.on('race:persistence:error', handleRacePersistenceError);

    const manager = socket.io;
    if (manager) {
      manager.on('reconnect_attempt', handleReconnectAttempt);
      manager.on('reconnect', handleReconnect);
      manager.on('reconnect_failed', handleReconnectFailed);
    }

    return () => {
      socket.off('connect', handleConnect);
      socket.off('disconnect', handleDisconnect);
      socket.off('connect_error', handleConnectError);
      socket.off('room:state', handleRoomState);
      socket.off('race:start', handleRaceStart);
      socket.off('race:cancelled', handleRaceCancelled);
      socket.off('race:progress', handleRaceProgress);
      socket.off('race:result', handleRaceResult);
      socket.off('race:persistence:error', handleRacePersistenceError);

      if (manager) {
        manager.off('reconnect_attempt', handleReconnectAttempt);
        manager.off('reconnect', handleReconnect);
        manager.off('reconnect_failed', handleReconnectFailed);
      }
    };
  }, [flushPendingBatches, getServerNow, seedFromServerTime]);

  useEffect(() => {
    if (racePhase !== 'countdown' || !race || typeof race.startAt !== 'number') {
      return undefined;
    }

    const updateTimer = () => {
      const remaining = Math.max(0, race.startAt - getServerNow());
      setCountdownMsLeft(remaining);
      if (remaining <= 0) {
        setRacePhase('racing');
        setGoBannerActive(true);
        if (goBannerTimerRef.current) {
          clearTimeout(goBannerTimerRef.current);
        }
        goBannerTimerRef.current = setTimeout(() => {
          setGoBannerActive(false);
          goBannerTimerRef.current = null;
        }, 1000);
      }
    };

    updateTimer();
    const timerId = setInterval(updateTimer, COUNTDOWN_TICK_MS);
    return () => clearInterval(timerId);
  }, [getServerNow, race, racePhase]);

  const ensureConnected = useCallback(async () => {
    if (socket.connected) {
      return;
    }
    setConnectionStatus('connecting');
    connectSocket();

    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        cleanup();
        reject(new Error('Connection to race server timed out.'));
      }, 8000);

      const onConnect = () => {
        cleanup();
        resolve();
      };

      const onError = (err) => {
        cleanup();
        reject(new Error(err?.message || 'Socket connection failed.'));
      };

      const cleanup = () => {
        clearTimeout(timeout);
        socket.off('connect', onConnect);
        socket.off('connect_error', onError);
      };

      socket.on('connect', onConnect);
      socket.on('connect_error', onError);
    });
  }, []);

  const quickMatch = useCallback(async () => {
    setIsJoiningRoom(true);
    setSocketError(null);
    try {
      await ensureConnected();
      const ack = await emitWithAck('room:quick', { mode: 'public' });
      if (ack && ack.room) {
        setRoom(ack.room);
        setResultsPayload(null);
        setRace(null);
        setRacePhase('lobby');
      }
      return ack;
    } catch (err) {
      setSocketError(err.message || 'Failed to enter quick match.');
      throw err;
    } finally {
      setIsJoiningRoom(false);
    }
  }, [ensureConnected]);

  const createPrivateRoom = useCallback(
    async ({ maxRacers = 4, mode = 'private' } = {}) => {
      setIsJoiningRoom(true);
      setSocketError(null);
      try {
        await ensureConnected();
        const ack = await emitWithAck('room:create', { mode, maxRacers });
        if (ack && ack.room) {
          setRoom(ack.room);
          setResultsPayload(null);
          setRace(null);
          setRacePhase('lobby');
        }
        return ack;
      } catch (err) {
        setSocketError(err.message || 'Failed to create room.');
        throw err;
      } finally {
        setIsJoiningRoom(false);
      }
    },
    [ensureConnected]
  );

  const joinRoom = useCallback(
    async (code) => {
      const normalized = typeof code === 'string' ? code.trim().toUpperCase() : '';
      if (!normalized) {
        throw new Error('Room code is required.');
      }
      setIsJoiningRoom(true);
      setSocketError(null);
      try {
        await ensureConnected();
        const ack = await emitWithAck('room:join', { code: normalized });
        if (ack && ack.room) {
          setRoom(ack.room);
          setResultsPayload(null);
          setRace(null);
          setRacePhase('lobby');
        }
        return ack;
      } catch (err) {
        setSocketError(err.message || 'Failed to join room.');
        throw err;
      } finally {
        setIsJoiningRoom(false);
      }
    },
    [ensureConnected]
  );

  const setReady = useCallback(
    async (ready = true) => {
      if (!room?.code) {
        throw new Error('Join a room first.');
      }
      setIsTogglingReady(true);
      setSocketError(null);
      try {
        await ensureConnected();
        const ack = await emitWithAck('room:ready', {
          code: room.code,
          ready: Boolean(ready),
        });
        if (ack && ack.room) {
          setRoom(ack.room);
        }
        return ack;
      } catch (err) {
        setSocketError(err.message || 'Failed to update readiness.');
        throw err;
      } finally {
        setIsTogglingReady(false);
      }
    },
    [ensureConnected, room?.code]
  );

  const retryConnection = useCallback(async () => {
    setSocketError(null);
    setConnectionStatus('connecting');
    try {
      await ensureConnected();
      if (room?.code) {
        const ack = await emitWithAck('room:join', { code: room.code });
        if (ack && ack.room) {
          setRoom(ack.room);
        }
      }
    } catch (err) {
      setConnectionStatus('disconnected');
      setSocketError(err.message || 'Unable to reconnect to race server.');
    }
  }, [ensureConnected, room?.code]);

  const leaveRoom = useCallback(
    async (codeOverride = null) => {
      const code = codeOverride || room?.code;
      pendingBatchesRef.current = [];

      if (code && socket.connected) {
        try {
          await emitWithAck('room:leave', { code });
        } catch (_err) {
          // Best-effort leave
        }
      }

      setRoom(null);
      setRace(null);
      setResultsPayload(null);
      setProgressByUser({});
      setCountdownMsLeft(0);
      setRacePhase('idle');
    },
    [room]
  );

  const sendKeyBatch = useCallback(
    async (batch) => {
      if (!batch || !batch.raceId) {
        return null;
      }

      if (!socket.connected) {
        pendingBatchesRef.current.push(batch);
        return null;
      }

      try {
        const ack = await emitWithAck('race:keys', batch, 5000);
        return ack;
      } catch (err) {
        if (err && err.ack && err.ack.duplicate) {
          return err.ack;
        }
        if (!socket.connected) {
          pendingBatchesRef.current.push(batch);
        }
        return null;
      }
    },
    []
  );

  const sendTelemetry = useCallback((telemetry) => {
    if (!socket.connected || !telemetry || !telemetry.raceId) {
      return;
    }
    socket.emit('race:telemetry', telemetry);
  }, []);

  const resetRace = useCallback(() => {
    pendingBatchesRef.current = [];
    setRace(null);
    setResultsPayload(null);
    setCountdownMsLeft(0);
    setProgressByUser({});
    setRacePhase(room ? 'lobby' : 'idle');
  }, [room]);

  const racers = useMemo(() => {
    const roomRacers = room && Array.isArray(room.racers) ? room.racers : [];
    const byId = new Map();

    for (const r of roomRacers) {
      const uid = String(r.userId);
      const live = progressByUser[uid] || {};
      byId.set(uid, {
        userId: uid,
        username: r.username || live.username || 'Player',
        connected: r.connected !== undefined ? Boolean(r.connected) : true,
        ready: Boolean(r.ready),
        isHost: room?.hostId ? String(room.hostId) === uid : false,
        isSelf: currentUserId ? currentUserId === uid : false,
        progress: live.progress ?? 0,
        typedChars: live.typedChars ?? 0,
        netWpm: live.netWpm ?? 0,
        accuracy: live.accuracy ?? 100,
        isFinished: Boolean(live.isFinished),
        place: live.place ?? null,
      });
    }

    Object.entries(progressByUser).forEach(([uid, live]) => {
      if (!byId.has(uid)) {
        byId.set(uid, {
          userId: uid,
          username: live.username || 'Player',
          connected: true,
          isHost: false,
          isSelf: currentUserId ? currentUserId === uid : false,
          progress: live.progress ?? 0,
          typedChars: live.typedChars ?? 0,
          netWpm: live.netWpm ?? 0,
          accuracy: live.accuracy ?? 100,
          isFinished: Boolean(live.isFinished),
          place: live.place ?? null,
        });
      }
    });

    return Array.from(byId.values()).sort((a, b) => {
      if (a.isSelf !== b.isSelf) return a.isSelf ? -1 : 1;
      if (b.progress !== a.progress) return b.progress - a.progress;
      return b.netWpm - a.netWpm;
    });
  }, [currentUserId, progressByUser, room]);

  return {
    connectionStatus,
    socketError,
    clearSocketError: useCallback(() => setSocketError(null), []),
    room,
    race,
    racePhase,
    countdownMsLeft,
    goBannerActive,
    racers,
    results: resultsPayload,
    isJoiningRoom,
    isTogglingReady,
    clockSync: {
      offsetMs,
      rttMs,
      isSynced,
      getServerNow,
      syncNow,
    },
    quickMatch,
    createPrivateRoom,
    joinRoom,
    setReady,
    retryConnection,
    leaveRoom,
    sendKeyBatch,
    sendTelemetry,
    resetRace,
  };
}

export default useRace;
