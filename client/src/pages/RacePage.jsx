import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Countdown } from '../components/Countdown';
import { KeyHeatmap } from '../components/KeyHeatmap';
import { Results } from '../components/Results';
import { Track } from '../components/Track';
import { TypingArea } from '../components/TypingArea';
import { useTyping } from '../hooks/useTyping';
import { saveRaceKeyHeatmap } from '../utils/keyHeatmapStorage';

function extractUserId(user) {
  if (!user) return null;
  const raw = user.userId ?? user.id ?? user._id ?? user.guestId;
  return raw ? String(raw) : null;
}

export function RacePage({
  user = null,
  raceController,
  onStartGuest,
}) {
  const { roomCode: routeRoomCode } = useParams();
  const navigate = useNavigate();

  const [joinInput, setJoinInput] = useState(routeRoomCode ? routeRoomCode.toUpperCase() : '');
  const [copiedCode, setCopiedCode] = useState(false);
  const [localError, setLocalError] = useState(null);
  const autoJoinedCodeRef = useRef(null);
  const savedRaceHeatmapRef = useRef(null);

  const localUserId = useMemo(() => extractUserId(user), [user]);

  const {
    connectionStatus,
    socketError,
    clearSocketError,
    room,
    race,
    racePhase,
    countdownMsLeft,
    goBannerActive,
    racers,
    results,
    isJoiningRoom,
    isTogglingReady,
    clockSync,
    quickMatch,
    joinRoom,
    setReady,
    retryConnection,
    leaveRoom,
    sendKeyBatch,
    sendTelemetry,
  } = raceController;

  const selfRacer = useMemo(
    () => racers.find((r) => r.isSelf) || null,
    [racers]
  );
  const connectedRacers = useMemo(
    () => racers.filter((r) => r.connected !== false),
    [racers]
  );
  const readyCount = useMemo(
    () => connectedRacers.filter((r) => r.ready).length,
    [connectedRacers]
  );
  const isSelfReady = Boolean(selfRacer?.ready);

  const isTypingEnabled = racePhase === 'racing';
  const isFinished = racePhase === 'finished';

  const typing = useTyping({
    raceId: race?.raceId || null,
    targetText: race?.targetText || '',
    startAt: race?.startAt ?? null,
    getServerNow: clockSync.getServerNow,
    isEnabled: isTypingEnabled,
    isFinishedExternally: isFinished,
    onBatchReady: sendKeyBatch,
    onTelemetry: sendTelemetry,
  });

  // Auto-join room from `/race/:roomCode` when arriving via invite link
  useEffect(() => {
    const targetCode = routeRoomCode ? routeRoomCode.trim().toUpperCase() : '';
    if (!targetCode) return;
    if (room?.code === targetCode) return;
    if (autoJoinedCodeRef.current === targetCode) return;

    let cancelled = false;
    autoJoinedCodeRef.current = targetCode;

    (async () => {
      try {
        if (!user && typeof onStartGuest === 'function') {
          await onStartGuest();
        }
        if (!cancelled) {
          await joinRoom(targetCode);
        }
      } catch (err) {
        if (!cancelled) {
          setLocalError(err.message || `Could not join room ${targetCode}.`);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [joinRoom, onStartGuest, room?.code, routeRoomCode, user]);

  // Persist per-key accuracy heatmap once a race finishes
  useEffect(() => {
    if (
      racePhase === 'finished' &&
      race?.raceId &&
      savedRaceHeatmapRef.current !== race.raceId &&
      Object.keys(typing.keyStats || {}).length > 0
    ) {
      savedRaceHeatmapRef.current = race.raceId;
      saveRaceKeyHeatmap(localUserId, typing.keyStats);
    }
  }, [localUserId, race?.raceId, racePhase, typing.keyStats]);

  const handleCopyCode = async () => {
    if (!room?.code || typeof navigator === 'undefined' || !navigator.clipboard) {
      return;
    }
    try {
      await navigator.clipboard.writeText(room.code);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1800);
    } catch (_err) {
      // Ignore clipboard permission errors
    }
  };

  const handleLeave = async () => {
    await leaveRoom();
    navigate('/');
  };

  const handlePlayAgain = async () => {
    setLocalError(null);
    try {
      await leaveRoom();
      if (!user && typeof onStartGuest === 'function') {
        await onStartGuest();
      }
      const ack = await quickMatch();
      const nextCode = ack?.room?.code;
      navigate(nextCode ? `/race/${nextCode}` : '/race');
    } catch (err) {
      setLocalError(err.message || 'Failed to queue next race.');
    }
  };

  const handleManualJoin = async (event) => {
    event.preventDefault();
    const cleaned = joinInput.trim().toUpperCase();
    if (!cleaned) return;
    setLocalError(null);
    try {
      if (!user && typeof onStartGuest === 'function') {
        await onStartGuest();
      }
      const ack = await joinRoom(cleaned);
      navigate(`/race/${ack?.room?.code || cleaned}`);
    } catch (err) {
      setLocalError(err.message || 'Unable to join room.');
    }
  };

  const handleQuickStart = async () => {
    setLocalError(null);
    try {
      if (!user && typeof onStartGuest === 'function') {
        await onStartGuest();
      }
      const ack = await quickMatch();
      if (ack?.room?.code) {
        navigate(`/race/${ack.room.code}`);
      }
    } catch (err) {
      setLocalError(err.message || 'Unable to enter quick match.');
    }
  };

  const bannerError = localError || socketError;

  return (
    <main className="tr-page">
      <div className="tr-arena-header">
        <div>
          <span className="tr-eyebrow">Race Arena</span>
          <h1>
            {room?.code ? `Room ${room.code}` : 'Matchmaking & Arena'}
          </h1>
        </div>

        <div className="tr-arena-header__meta">
          <span className="tr-meta-chip">
            Clock:{' '}
            <strong>
              {clockSync.isSynced
                ? `Synced (${clockSync.rttMs ?? 0}ms RTT)`
                : 'Syncing...'}
            </strong>
          </span>
          <span className="tr-meta-chip">
            Socket: <strong>{connectionStatus}</strong>
          </span>
          {room && (
            <button
              type="button"
              className="tr-btn tr-btn-sm tr-btn-secondary"
              onClick={handleLeave}
            >
              Leave Room
            </button>
          )}
        </div>
      </div>

      {bannerError && (
        <div className="tr-banner tr-banner--error" role="alert">
          <span>{bannerError}</span>
          <div className="tr-banner__actions">
            {connectionStatus === 'disconnected' && (
              <button
                type="button"
                className="tr-btn tr-btn-sm tr-btn-primary"
                onClick={retryConnection}
              >
                Retry Connection
              </button>
            )}
            <button
              type="button"
              className="tr-btn tr-btn-sm tr-btn-secondary"
              onClick={() => {
                setLocalError(null);
                clearSocketError();
              }}
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {!room && racePhase === 'idle' && (
        <section className="tr-card tr-empty-arena">
          <h2>Enter a Race Room</h2>
          <p className="tr-muted">
            Start a public Quick Match or enter a 6-character room code to join teammates.
          </p>
          <div className="tr-empty-arena__actions">
            <button
              type="button"
              className="tr-btn tr-btn-primary"
              onClick={handleQuickStart}
              disabled={isJoiningRoom}
            >
              {isJoiningRoom ? 'Matching...' : '⚡ Quick Match'}
            </button>

            <form onSubmit={handleManualJoin} className="tr-inline-join">
              <input
                type="text"
                placeholder="Room code (e.g. K9P4TX)"
                value={joinInput}
                onChange={(e) => setJoinInput(e.target.value.toUpperCase())}
                maxLength={10}
                disabled={isJoiningRoom}
              />
              <button
                type="submit"
                className="tr-btn tr-btn-secondary"
                disabled={isJoiningRoom}
              >
                Join
              </button>
            </form>
          </div>
        </section>
      )}

      {room && racePhase === 'lobby' && (
        <section className="tr-card tr-lobby-card" aria-label="Waiting lobby">
          <div className="tr-lobby-card__top">
            <div>
              <span className="tr-badge tr-badge--self">
                {room.mode === 'public' ? 'PUBLIC MATCHMAKING' : 'PRIVATE ROOM'}
              </span>
              <h2>Waiting for Racers ({racers.length}/{room.maxRacers})</h2>
              <p className="tr-muted">
                {room.mode === 'public'
                  ? 'Click Ready to start once 2+ racers are ready, or wait for matchmaking.'
                  : 'Share the room code below. All connected racers must click Ready (min 2 players) to start the 5-second countdown.'}
              </p>
            </div>

            <div className="tr-code-box">
              <span className="tr-code-box__label">ROOM CODE</span>
              <strong className="tr-code-box__value">{room.code}</strong>
              <button
                type="button"
                className="tr-btn tr-btn-sm tr-btn-secondary"
                onClick={handleCopyCode}
              >
                {copiedCode ? 'Copied!' : 'Copy Code'}
              </button>
            </div>
          </div>

          <div className="tr-roster">
            {racers.map((racer) => (
              <div
                key={racer.userId}
                className={`tr-roster-item ${racer.isSelf ? 'is-self' : ''}`}
              >
                <div className="tr-roster-item__left">
                  <span
                    className={`tr-dot ${racer.connected ? 'is-online' : 'is-offline'}`}
                    aria-hidden="true"
                  />
                  <strong>{racer.username}</strong>
                  {racer.isSelf && <span className="tr-badge tr-badge--self">YOU</span>}
                  {racer.isHost && <span className="tr-badge tr-badge--host">HOST</span>}
                </div>
                <span
                  className={`tr-badge ${
                    !racer.connected
                      ? 'tr-badge--warn'
                      : racer.ready
                        ? 'tr-badge--done'
                        : 'tr-badge--muted'
                  }`}
                >
                  {!racer.connected
                    ? 'Reconnecting...'
                    : racer.ready
                      ? 'Ready'
                      : 'Not Ready'}
                </span>
              </div>
            ))}
          </div>

          <div className="tr-lobby-card__actions">
            <div className="tr-lobby-card__ready-summary">
              <strong>
                {readyCount}/{connectedRacers.length} Ready
              </strong>
              <span className="tr-muted">
                {connectedRacers.length < 2
                  ? 'Waiting for at least 2 players to join...'
                  : readyCount === connectedRacers.length
                    ? 'All players ready! Starting synchronized countdown...'
                    : 'Waiting for all players to click Ready.'}
              </span>
            </div>

            <button
              type="button"
              className={`tr-btn tr-btn-lg ${isSelfReady ? 'tr-btn-secondary' : 'tr-btn-primary'}`}
              onClick={() => setReady(!isSelfReady)}
              disabled={isTogglingReady || connectionStatus !== 'connected'}
            >
              {isTogglingReady
                ? 'Updating...'
                : isSelfReady
                  ? 'Cancel Ready'
                  : 'Ready'}
            </button>
          </div>
        </section>
      )}

      {(racePhase === 'countdown' || racePhase === 'racing' || racePhase === 'finished') && (
        <div className="tr-stack">
          {racePhase === 'countdown' && (
            <Countdown
              countdownMsLeft={countdownMsLeft}
              targetText={race?.targetText || ''}
              rttMs={clockSync.rttMs}
              isSynced={clockSync.isSynced}
            />
          )}

          {racePhase === 'racing' && goBannerActive && (
            <div className="tr-go-banner" role="status" aria-live="assertive">
              <strong>GO!</strong>
              <span>Race started — start typing now!</span>
            </div>
          )}

          <Track
            racers={racers}
            localUserId={localUserId}
            localProgress={racePhase === 'racing' ? typing.progress : null}
            localNetWpm={racePhase === 'racing' ? typing.netWpm : null}
            raceStatus={racePhase}
          />

          {racePhase !== 'finished' && (
            <TypingArea
              targetText={race?.targetText || ''}
              typedText={typing.typedText}
              charStates={typing.charStates}
              netWpm={typing.netWpm}
              grossWpm={typing.grossWpm}
              accuracy={typing.accuracy}
              progress={typing.progress}
              errorCount={typing.errorCount}
              elapsedMs={typing.elapsedMs}
              isEnabled={isTypingEnabled}
              isCompleted={typing.isCompleted}
              pasteWarning={typing.pasteWarning}
              onKeyDown={typing.handleKeyDown}
              onInputChange={typing.handleInputChange}
              onPaste={typing.handlePaste}
            />
          )}

          {racePhase === 'finished' && (
            <>
              <Results
                resultsPayload={results}
                localUserId={localUserId}
                onPlayAgain={handlePlayAgain}
                onBackToLobby={handleLeave}
                isActionLoading={isJoiningRoom}
              />
              <KeyHeatmap
                keyStats={typing.keyStats}
                title="Race Key Accuracy Heatmap"
                subtitle="Review your accuracy on each key and inspect mistyped characters from this race."
              />
            </>
          )}
        </div>
      )}
    </main>
  );
}

export default RacePage;
