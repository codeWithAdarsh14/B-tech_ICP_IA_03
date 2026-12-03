import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';

export function HomePage({
  user = null,
  raceController,
  onStartGuest,
}) {
  const navigate = useNavigate();

  const [joinCode, setJoinCode] = useState('');
  const [maxRacers, setMaxRacers] = useState(4);
  const [guestName, setGuestName] = useState('');
  const [actionError, setActionError] = useState(null);
  const [isGuestLoading, setIsGuestLoading] = useState(false);

  const ensureSession = async () => {
    if (user) {
      return user;
    }
    if (typeof onStartGuest === 'function') {
      setIsGuestLoading(true);
      try {
        return await onStartGuest(guestName.trim() || undefined);
      } finally {
        setIsGuestLoading(false);
      }
    }
    throw new Error('Please sign in or enter a guest session first.');
  };

  const handleQuickMatch = async () => {
    setActionError(null);
    try {
      await ensureSession();
      const ack = await raceController.quickMatch();
      const code = ack?.room?.code;
      navigate(code ? `/race/${code}` : '/race');
    } catch (err) {
      setActionError(err.message || 'Could not start quick match.');
    }
  };

  const handleCreatePrivate = async (event) => {
    event.preventDefault();
    setActionError(null);
    try {
      await ensureSession();
      const ack = await raceController.createPrivateRoom({ maxRacers, mode: 'private' });
      const code = ack?.room?.code;
      navigate(code ? `/race/${code}` : '/race');
    } catch (err) {
      setActionError(err.message || 'Could not create private room.');
    }
  };

  const handleJoinRoom = async (event) => {
    event.preventDefault();
    const cleaned = joinCode.trim().toUpperCase();
    if (!cleaned) {
      setActionError('Enter a room code to join.');
      return;
    }
    setActionError(null);
    try {
      await ensureSession();
      const ack = await raceController.joinRoom(cleaned);
      const code = ack?.room?.code || cleaned;
      navigate(`/race/${code}`);
    } catch (err) {
      setActionError(err.message || 'Could not join room.');
    }
  };

  const handleGuestOnly = async (event) => {
    event.preventDefault();
    setActionError(null);
    try {
      await ensureSession();
    } catch (err) {
      setActionError(err.message || 'Failed to create guest session.');
    }
  };

  const isBusy = raceController.isJoiningRoom || isGuestLoading;
  const activeError = actionError || raceController.socketError;

  return (
    <main className="tr-page">
      <section className="tr-hero">
        <div className="tr-hero__content">
          <span className="tr-eyebrow">Real-Time Multiplayer Arena</span>
          <h1>Compete in Synchronized Typing Races</h1>
          <p className="tr-hero__subtitle">
            Server-synchronized countdowns, live multi-lane race tracks, authoritative WPM scoring,
            and per-key accuracy heatmaps.
          </p>

          <div className="tr-hero__cta">
            <button
              type="button"
              className="tr-btn tr-btn-primary tr-btn-lg"
              onClick={handleQuickMatch}
              disabled={isBusy}
            >
              {isBusy ? 'Connecting...' : '⚡ Quick Match'}
            </button>
            <Link to="/leaderboard" className="tr-btn tr-btn-secondary tr-btn-lg">
              View Leaderboards
            </Link>
          </div>
        </div>

        <div className="tr-card tr-identity-card">
          {user ? (
            <>
              <span className="tr-eyebrow">Ready to Race</span>
              <h2>{user.username || user.displayName}</h2>
              <p className="tr-muted">
                {user.isGuest || user.role === 'GUEST'
                  ? 'Playing as Guest. Upgrade anytime to save permanent rankings.'
                  : 'Signed-in Racer. Your completed races count toward global leaderboards.'}
              </p>
              <div className="tr-identity-card__actions">
                <Link to="/profile" className="tr-btn tr-btn-secondary">
                  Stats &amp; Heatmap
                </Link>
                {(user.isGuest || user.role === 'GUEST') && (
                  <Link to="/auth?mode=upgrade" className="tr-btn tr-btn-primary">
                    Upgrade Account
                  </Link>
                )}
              </div>
            </>
          ) : (
            <form onSubmit={handleGuestOnly} className="tr-stack">
              <span className="tr-eyebrow">Instant Entry</span>
              <h2>Play as Guest or Sign In</h2>
              <p className="tr-muted">
                Quick Match creates a guest session automatically, or pick a nickname now.
              </p>
              <label className="tr-field">
                <span>Guest Nickname (optional)</span>
                <input
                  type="text"
                  maxLength={24}
                  placeholder="e.g. SwiftKeys99"
                  value={guestName}
                  onChange={(e) => setGuestName(e.target.value)}
                />
              </label>
              <div className="tr-identity-card__actions">
                <button
                  type="submit"
                  className="tr-btn tr-btn-primary"
                  disabled={isBusy}
                >
                  {isGuestLoading ? 'Starting...' : 'Continue as Guest'}
                </button>
                <Link to="/auth" className="tr-btn tr-btn-secondary">
                  Sign In / Register
                </Link>
              </div>
            </form>
          )}
        </div>
      </section>

      {activeError && (
        <div className="tr-banner tr-banner--error" role="alert">
          <span>{activeError}</span>
          <button
            type="button"
            className="tr-btn tr-btn-sm tr-btn-secondary"
            onClick={() => {
              setActionError(null);
              raceController.clearSocketError();
            }}
          >
            Dismiss
          </button>
        </div>
      )}

      {raceController.room && (
        <div className="tr-banner tr-banner--info">
          <span>
            You are currently in room <strong>{raceController.room.code}</strong> ({raceController.room.status}).
          </span>
          <Link
            to={`/race/${raceController.room.code}`}
            className="tr-btn tr-btn-sm tr-btn-primary"
          >
            Return to Room
          </Link>
        </div>
      )}

      <section className="tr-grid-3" aria-label="Matchmaking options">
        <article className="tr-card tr-mode-card">
          <div className="tr-mode-card__icon" aria-hidden="true">🌐</div>
          <h3>Public Quick Match</h3>
          <p className="tr-muted">
            Automatically join an open public lobby. Races start once the room fills or after the
            10-second matchmaking timer.
          </p>
          <button
            type="button"
            className="tr-btn tr-btn-primary"
            onClick={handleQuickMatch}
            disabled={isBusy}
          >
            {isBusy ? 'Matching...' : 'Find Public Race'}
          </button>
        </article>

        <article className="tr-card tr-mode-card">
          <div className="tr-mode-card__icon" aria-hidden="true">🔒</div>
          <h3>Create Private Room</h3>
          <p className="tr-muted">
            Generate an invite-only 6-character code and invite friends to compete on the same track.
          </p>
          <form onSubmit={handleCreatePrivate} className="tr-inline-form">
            <label className="tr-field">
              <span>Max Racers</span>
              <select
                value={maxRacers}
                onChange={(e) => setMaxRacers(Number(e.target.value))}
                disabled={isBusy}
              >
                {[2, 3, 4, 5, 6, 7, 8].map((count) => (
                  <option key={count} value={count}>
                    {count} racers
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" className="tr-btn tr-btn-secondary" disabled={isBusy}>
              Create Room
            </button>
          </form>
        </article>

        <article className="tr-card tr-mode-card">
          <div className="tr-mode-card__icon" aria-hidden="true">🔑</div>
          <h3>Join by Room Code</h3>
          <p className="tr-muted">
            Have a friend&apos;s room code? Enter it below to jump directly into their lobby.
          </p>
          <form onSubmit={handleJoinRoom} className="tr-inline-form">
            <label className="tr-field">
              <span>Room Code</span>
              <input
                type="text"
                maxLength={10}
                placeholder="ABC123"
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                disabled={isBusy}
              />
            </label>
            <button type="submit" className="tr-btn tr-btn-secondary" disabled={isBusy}>
              Join Room
            </button>
          </form>
        </article>
      </section>
    </main>
  );
}

export default HomePage;
