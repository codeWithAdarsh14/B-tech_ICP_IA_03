import React from 'react';

const RACER_COLORS = [
  '#3b82f6',
  '#22c55e',
  '#a855f7',
  '#f59e0b',
  '#06b6d4',
  '#ec4899',
  '#eab308',
  '#f97316',
];

function getInitials(username = 'P') {
  const clean = String(username || 'P').trim();
  if (!clean) return 'P';
  const parts = clean.split(/[\s_-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

export function Track({
  racers = [],
  localUserId = null,
  localProgress = null,
  localNetWpm = null,
  raceStatus = 'racing',
}) {
  const normalizedRacers = racers.map((racer, idx) => {
    const isSelf =
      racer.isSelf || (localUserId && String(racer.userId) === String(localUserId));
    const progress =
      isSelf && typeof localProgress === 'number'
        ? Math.max(racer.progress || 0, localProgress)
        : Number(racer.progress) || 0;
    const clampedProgress = Math.max(0, Math.min(100, progress));
    const displayWpm =
      isSelf && typeof localNetWpm === 'number' && localNetWpm > 0
        ? localNetWpm
        : Number(racer.netWpm) || 0;

    return {
      ...racer,
      isSelf,
      clampedProgress,
      displayWpm,
      color: RACER_COLORS[idx % RACER_COLORS.length],
    };
  });

  return (
    <section className="tr-card tr-track" aria-label="Live race track">
      <div className="tr-track__header">
        <div>
          <h2 className="tr-card-title">Live Race Track</h2>
          <p className="tr-muted">
            {raceStatus === 'finished'
              ? 'Final track positions'
              : `${normalizedRacers.length} racer${normalizedRacers.length === 1 ? '' : 's'} on the grid`}
          </p>
        </div>
        <div className="tr-track__finish-label" aria-hidden="true">
          <span>FINISH</span>
        </div>
      </div>

      {normalizedRacers.length === 0 ? (
        <div className="tr-empty-inline">Waiting for racers to join the lane...</div>
      ) : (
        <div className="tr-track__lanes">
          {normalizedRacers.map((racer) => (
            <div
              key={racer.userId}
              className={`tr-lane ${racer.isSelf ? 'tr-lane--self' : ''} ${
                racer.isFinished ? 'tr-lane--finished' : ''
              }`}
            >
              <div className="tr-lane__meta">
                <div className="tr-lane__identity">
                  <span
                    className="tr-avatar"
                    style={{ backgroundColor: racer.color }}
                    aria-hidden="true"
                  >
                    {getInitials(racer.username)}
                  </span>
                  <span className="tr-lane__name">
                    {racer.username}
                    {racer.isSelf && <span className="tr-badge tr-badge--self">YOU</span>}
                    {racer.isHost && <span className="tr-badge tr-badge--host">HOST</span>}
                  </span>
                  {racer.connected === false && (
                    <span className="tr-badge tr-badge--warn">Reconnecting</span>
                  )}
                </div>

                <div className="tr-lane__stats">
                  <span className="tr-stat-pill">
                    <strong>{Math.round(racer.displayWpm)}</strong> WPM
                  </span>
                  <span className="tr-stat-pill tr-stat-pill--muted">
                    {Math.round(racer.clampedProgress)}%
                  </span>
                  {racer.isFinished && (
                    <span className="tr-badge tr-badge--done">
                      {racer.place ? `#${racer.place}` : 'Finished'}
                    </span>
                  )}
                </div>
              </div>

              <div
                className="tr-lane__rail"
                role="progressbar"
                aria-label={`${racer.username} progress`}
                aria-valuenow={Math.round(racer.clampedProgress)}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <div
                  className="tr-lane__fill"
                  style={{
                    width: `${racer.clampedProgress}%`,
                    backgroundColor: racer.color,
                  }}
                />
                <div
                  className="tr-lane__runner"
                  style={{
                    left: `calc(${racer.clampedProgress}% - 14px)`,
                    borderColor: racer.color,
                  }}
                >
                  <span className="tr-lane__runner-dot" style={{ backgroundColor: racer.color }} />
                </div>
                <div className="tr-lane__finish-line" aria-hidden="true" />
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

export default Track;
