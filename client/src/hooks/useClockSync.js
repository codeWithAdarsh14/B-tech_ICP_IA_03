import { useCallback, useEffect, useRef, useState } from 'react';
import { socket } from '../socket';

const MAX_SAMPLES = 8;
const SYNC_BURST_COUNT = 5;
const SYNC_BURST_INTERVAL_MS = 220;
const PERIODIC_SYNC_INTERVAL_MS = 15000;

/**
 * Synchronizes client clock against the backend Socket.IO server using `time:ping` / `time:pong`.
 * Uses lowest-RTT samples to estimate offset = serverTime + rtt/2 - clientReceiveTime.
 */
export function useClockSync({ enabled = true } = {}) {
  const [offsetMs, setOffsetMs] = useState(0);
  const [rttMs, setRttMs] = useState(null);
  const [isSynced, setIsSynced] = useState(false);

  const offsetRef = useRef(0);
  const samplesRef = useRef([]);
  const burstTimersRef = useRef([]);

  const clearBurstTimers = useCallback(() => {
    for (const timer of burstTimersRef.current) {
      clearTimeout(timer);
    }
    burstTimersRef.current = [];
  }, []);

  const sendPing = useCallback(() => {
    if (!socket.connected) {
      return;
    }
    socket.emit('time:ping', { clientSendTime: Date.now() });
  }, []);

  const syncBurst = useCallback(() => {
    clearBurstTimers();
    if (!socket.connected) {
      return;
    }

    for (let i = 0; i < SYNC_BURST_COUNT; i += 1) {
      const timer = setTimeout(() => {
        sendPing();
      }, i * SYNC_BURST_INTERVAL_MS);
      burstTimersRef.current.push(timer);
    }
  }, [clearBurstTimers, sendPing]);

  const seedFromServerTime = useCallback(
    (serverTime) => {
      if (isSynced || typeof serverTime !== 'number' || !Number.isFinite(serverTime)) {
        return;
      }
      const approxOffset = Math.round(serverTime - Date.now());
      offsetRef.current = approxOffset;
      setOffsetMs(approxOffset);
    },
    [isSynced]
  );

  useEffect(() => {
    if (!enabled) {
      return undefined;
    }

    const handlePong = (payload = {}) => {
      const clientReceiveTime = Date.now();
      const { clientSendTime, serverTime } = payload;

      if (
        typeof clientSendTime !== 'number' ||
        !Number.isFinite(clientSendTime) ||
        typeof serverTime !== 'number' ||
        !Number.isFinite(serverTime)
      ) {
        return;
      }

      const rtt = Math.max(0, clientReceiveTime - clientSendTime);
      const sampleOffset = serverTime + rtt / 2 - clientReceiveTime;

      const nextSamples = [...samplesRef.current, { rtt, offset: sampleOffset }].slice(
        -MAX_SAMPLES
      );
      samplesRef.current = nextSamples;

      const sortedByRtt = [...nextSamples].sort((a, b) => a.rtt - b.rtt);
      const best = sortedByRtt.slice(0, Math.min(3, sortedByRtt.length));
      const avgOffset = Math.round(
        best.reduce((sum, item) => sum + item.offset, 0) / best.length
      );
      const bestRtt = Math.round(best[0].rtt);

      offsetRef.current = avgOffset;
      setOffsetMs(avgOffset);
      setRttMs(bestRtt);
      setIsSynced(true);
    };

    const handleConnect = () => {
      syncBurst();
    };

    socket.on('time:pong', handlePong);
    socket.on('connect', handleConnect);

    if (socket.connected) {
      syncBurst();
    }

    const periodicTimer = setInterval(() => {
      if (socket.connected) {
        sendPing();
      }
    }, PERIODIC_SYNC_INTERVAL_MS);

    return () => {
      socket.off('time:pong', handlePong);
      socket.off('connect', handleConnect);
      clearBurstTimers();
      clearInterval(periodicTimer);
    };
  }, [clearBurstTimers, enabled, sendPing, syncBurst]);

  const getServerNow = useCallback(() => Date.now() + offsetRef.current, []);

  return {
    offsetMs,
    rttMs,
    isSynced,
    getServerNow,
    syncNow: syncBurst,
    seedFromServerTime,
  };
}

export default useClockSync;
