import React, { useCallback, useEffect, useState } from 'react';
import { leaderboardApi } from '../services/apiClient';

function getTodayUtcDate() {
  return new Date().toISOString().slice(0, 10);
}

export function LeaderboardPage({ user = null }) {
  const [scope, setScope] = useState('daily'); // 'daily' | 'all-time'
  const [date, setDate] = useState(getTodayUtcDate);
  const [page, setPage] = useState(1);
  const [payload, setPayload] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState(null);

  const userId = user?.userId || user?.id || user?._id || null;

  const loadLeaderboard = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const data =
        scope === 'daily'
          ? await leaderboardApi.getDaily({ date, page, limit: 20, userId })
          : await leaderboardApi.getAllTime({ page, limit: 20, userId });
      setPayload(data);
    } catch (err) {
      setError(err.message || 'Failed to load leaderboard.');
    } finally {
      setIsLoading(false);
    }
  }, [date, page, scope, userId]);

  useEffect(() => {
    loadLeaderboard();
  }, [loadLeaderboard]);

  const entries = Array.isArray(payload?.entries) ? payload.entries : [];
  const pagination = payload?.pagination || { page: 1, totalPages: 1, totalEntries: entries.length };
  const currentUserEntry = payload?.currentUser;

  return (
    <main className="tr-page">
      <div className="tr-arena-header">
        <div>
          <span className="tr-eyebrow">Global Rankings</span>
          <h1>Leaderboards</h1>
          <p className="tr-muted">
            Ranked by best Net WPM, then Accuracy, then Raw WPM.
          </p>
        </div>

        <div className="tr-leaderboard-controls">
          <div className="tr-segmented" role="tablist" aria-label="Leaderboard scope">
            <button
              type="button"
              role="tab"
              aria-selected={scope === 'daily'}
              className={`tr-segmented__btn ${scope === 'daily' ? 'is-active' : ''}`}
              onClick={() => {
                setScope('daily');
                setPage(1);
              }}
            >
              Daily
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={scope === 'all-time'}
              className={`tr-segmented__btn ${scope === 'all-time' ? 'is-active' : ''}`}
              onClick={() => {
                setScope('all-time');
                setPage(1);
              }}
            >
              All-Time
            </button>
          </div>

          {scope === 'daily' && (
            <label className="tr-field tr-field--inline">
              <span>Date (UTC)</span>
              <input
                type="date"
                value={date}
                onChange={(e) => {
                  setDate(e.target.value);
                  setPage(1);
                }}
              />
            </label>
          )}
        </div>
      </div>

      {currentUserEntry && (
        <div className="tr-banner tr-banner--info">
          <span>
            Your {scope === 'daily' ? 'Daily' : 'All-Time'} Rank:{' '}
            <strong>#{currentUserEntry.rank}</strong> · Best{' '}
            <strong>{currentUserEntry.bestWpm} WPM</strong> (
            {Number(currentUserEntry.bestAccuracy || 0).toFixed(1)}% accuracy)
          </span>
        </div>
      )}

      {error && (
        <div className="tr-banner tr-banner--error" role="alert">
          <span>{error}</span>
          <button
            type="button"
            className="tr-btn tr-btn-sm tr-btn-secondary"
            onClick={loadLeaderboard}
          >
            Retry
          </button>
        </div>
      )}

      <section className="tr-card">
        {isLoading ? (
          <div className="tr-state-box" role="status">
            <div className="tr-spinner" aria-hidden="true" />
            <p className="tr-muted">Loading leaderboard rankings...</p>
          </div>
        ) : entries.length === 0 ? (
          <div className="tr-state-box">
            <p>No qualifying races found for this period yet.</p>
          </div>
        ) : (
          <>
            <div className="tr-table-wrap">
              <table className="tr-table">
                <thead>
                  <tr>
                    <th>Rank</th>
                    <th>Player</th>
                    <th>Best WPM</th>
                    <th>Accuracy</th>
                    <th>Raw WPM</th>
                    <th>Races</th>
                  </tr>
                </thead>
                <tbody>
                  {entries.map((entry) => {
                    const entryUser = entry.user || {};
                    const isSelf = userId && String(entryUser.userId) === String(userId);
                    return (
                      <tr
                        key={`${entry.rank}-${entryUser.userId}`}
                        className={isSelf ? 'tr-table__row--self' : ''}
                      >
                        <td>
                          <span className="tr-rank-pill tr-rank-pill--neutral">
                            #{entry.rank}
                          </span>
                        </td>
                        <td>
                          <div className="tr-racer-cell">
                            <strong>
                              {entryUser.displayName || entryUser.username || 'Player'}
                            </strong>
                            {entryUser.username && (
                              <span className="tr-muted">@{entryUser.username}</span>
                            )}
                            {isSelf && <span className="tr-badge tr-badge--self">YOU</span>}
                          </div>
                        </td>
                        <td>
                          <strong className="tr-text-primary">{entry.bestWpm}</strong>
                        </td>
                        <td>{Number(entry.bestAccuracy || 0).toFixed(1)}%</td>
                        <td>{entry.bestRawWpm ?? '—'}</td>
                        <td>{entry.racesCount ?? '—'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="tr-pagination">
              <span className="tr-muted">
                Page {pagination.page || page} of {pagination.totalPages || 1} (
                {pagination.totalEntries ?? entries.length} players)
              </span>
              <div className="tr-pagination__actions">
                <button
                  type="button"
                  className="tr-btn tr-btn-sm tr-btn-secondary"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  Previous
                </button>
                <button
                  type="button"
                  className="tr-btn tr-btn-sm tr-btn-secondary"
                  disabled={page >= (pagination.totalPages || 1)}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next
                </button>
              </div>
            </div>
          </>
        )}
      </section>
    </main>
  );
}

export default LeaderboardPage;
