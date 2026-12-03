import React from 'react';

function formatDuration(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) {
    return '—';
  }
  const seconds = ms / 1000;
  if (seconds < 60) {
    return `${seconds.toFixed(2)}s`;
  }
  const mins = Math.floor(seconds / 60);
  const rem = (seconds % 60).toFixed(1).padStart(4, '0');
  return `${mins}m ${rem}s`;
}

function getPlaceBadge(place) {
  if (place === 1) return { label: '1st', tone: 'gold' };
  if (place === 2) return { label: '2nd', tone: 'silver' };
  if (place === 3) return { label: '3rd', tone: 'bronze' };
  return { label: `#${place || '-'}`, tone: 'neutral' };
}

export function Results({
  resultsPayload = null,
  localUserId = null,
  onPlayAgain = null,
  onBackToLobby = null,
  isActionLoading = false,
}) {
  const results = Array.isArray(resultsPayload?.results) ? resultsPayload.results : [];
  const winner = results.find((entry) => entry.place === 1) || results[0] || null;
  const selfResult = results.find(
    (entry) => localUserId && String(entry.userId) === String(localUserId)
  );

  return (
    <section className="tr-card tr-results" aria-label="Race results">
      <div className="tr-results__header">
        <div>
          <span className="tr-eyebrow">Official Server Standings</span>
          <h2 className="tr-results__title">
            {winner
              ? localUserId && String(winner.userId) === String(localUserId)
                ? 'Race Complete — You Won!'
                : `Race Complete — Winner: ${winner.username || 'Player'}`
              : 'Race Complete'}
          </h2>
          {resultsPayload?.roomCode && (
            <p className="tr-muted">Room {resultsPayload.roomCode}</p>
          )}
        </div>

        <div className="tr-results__actions">
          {onPlayAgain && (
            <button
              type="button"
              className="tr-btn tr-btn-primary"
              onClick={onPlayAgain}
              disabled={isActionLoading}
            >
              {isActionLoading ? 'Matching...' : 'Play Again'}
            </button>
          )}
          {onBackToLobby && (
            <button
              type="button"
              className="tr-btn tr-btn-secondary"
              onClick={onBackToLobby}
              disabled={isActionLoading}
            >
              Back to Lobby
            </button>
          )}
        </div>
      </div>

      {selfResult && (
        <div className="tr-results__summary-grid">
          <div className="tr-summary-tile">
            <span className="tr-summary-tile__label">Placement</span>
            <strong className="tr-summary-tile__value">
              {getPlaceBadge(selfResult.place).label}
            </strong>
          </div>
          <div className="tr-summary-tile">
            <span className="tr-summary-tile__label">Net Speed</span>
            <strong className="tr-summary-tile__value tr-text-primary">
              {Math.round(selfResult.netWpm)} WPM
            </strong>
          </div>
          <div className="tr-summary-tile">
            <span className="tr-summary-tile__label">Raw Speed</span>
            <strong className="tr-summary-tile__value">
              {Math.round(selfResult.grossWpm)} WPM
            </strong>
          </div>
          <div className="tr-summary-tile">
            <span className="tr-summary-tile__label">Accuracy</span>
            <strong className="tr-summary-tile__value tr-text-success">
              {Number(selfResult.accuracy || 0).toFixed(1)}%
            </strong>
          </div>
          <div className="tr-summary-tile">
            <span className="tr-summary-tile__label">Time</span>
            <strong className="tr-summary-tile__value">
              {formatDuration(selfResult.timeMs)}
            </strong>
          </div>
        </div>
      )}

      {results.length === 0 ? (
        <div className="tr-empty-inline">No finalized results reported yet.</div>
      ) : (
        <div className="tr-table-wrap">
          <table className="tr-table">
            <thead>
              <tr>
                <th>Rank</th>
                <th>Racer</th>
                <th>Net WPM</th>
                <th>Raw WPM</th>
                <th>Accuracy</th>
                <th>Time</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {results.map((entry) => {
                const isSelf = localUserId && String(entry.userId) === String(localUserId);
                const badge = getPlaceBadge(entry.place);
                return (
                  <tr
                    key={entry.userId}
                    className={isSelf ? 'tr-table__row--self' : ''}
                  >
                    <td>
                      <span className={`tr-rank-pill tr-rank-pill--${badge.tone}`}>
                        {badge.label}
                      </span>
                    </td>
                    <td>
                      <div className="tr-racer-cell">
                        <strong>{entry.username || 'Player'}</strong>
                        {isSelf && <span className="tr-badge tr-badge--self">YOU</span>}
                        {entry.isGuest && <span className="tr-badge tr-badge--muted">GUEST</span>}
                      </div>
                    </td>
                    <td>
                      <strong>{Number(entry.netWpm || 0).toFixed(1)}</strong>
                    </td>
                    <td>{Number(entry.grossWpm || 0).toFixed(1)}</td>
                    <td>{Number(entry.accuracy || 0).toFixed(1)}%</td>
                    <td>{formatDuration(entry.timeMs)}</td>
                    <td>
                      <div className="tr-status-cell">
                        <span
                          className={`tr-badge ${
                            entry.isFinished ? 'tr-badge--done' : 'tr-badge--warn'
                          }`}
                        >
                          {entry.isFinished ? 'Completed' : 'Did Not Finish'}
                        </span>
                        {entry.flagged && (
                          <span
                            className="tr-badge tr-badge--danger"
                            title={
                              Array.isArray(entry.reasons) && entry.reasons.length > 0
                                ? entry.reasons.join(', ')
                                : 'Flagged by anti-cheat'
                            }
                          >
                            Flagged
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export default Results;
