import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createAdminApi } from '../services/adminApi';
import { AdminGuard } from '../components/admin/AdminGuard';
import { StatCard } from '../components/admin/StatCard';
import '../styles/admin.css';

function formatRelativeOrDate(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString();
}

export function AdminDashboardPage({
  user = null,
  isAuthLoading = false,
  apiClient = null,
  adminApi: injectedApi = null,
  skipGuard = false,
  onNavigateToFlags = null,
  onNavigateToUsers = null,
  onNavigateToRooms = null,
  onNavigateToRaces = null,
  onNavigateToAuditLogs = null,
  onNavigateHome = null,
}) {
  const adminApi = useMemo(
    () => injectedApi || createAdminApi({ apiClient }),
    [injectedApi, apiClient]
  );

  const [activeWindowDays, setActiveWindowDays] = useState(7);
  const [dashboard, setDashboard] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState(null);

  const fetchOverview = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const data = await adminApi.getDashboardOverview({
        activeWindowDays,
        activityLimit: 8,
      });
      setDashboard(data);
    } catch (err) {
      setError(err.message || 'Failed to load admin dashboard');
    } finally {
      setIsLoading(false);
    }
  }, [adminApi, activeWindowDays]);

  useEffect(() => {
    if (skipGuard || (user && (user.role === 'admin' || user.isAdmin === true))) {
      fetchOverview();
    }
  }, [fetchOverview, skipGuard, user]);

  const overview = dashboard && dashboard.overview;
  const recentActivity = dashboard && dashboard.recentActivity;

  const content = (
    <main className="tr-admin-page">
      <header className="tr-admin-header">
        <div>
          <h1>Admin Dashboard</h1>
          <p className="tr-section-subtitle">
            Platform telemetry, race volume, active players, and moderation queue overview.
          </p>
        </div>

        <div className="tr-admin-header__actions">
          <label className="tr-filter-field">
            <span>Active Window</span>
            <select
              aria-label="Select active users window"
              value={activeWindowDays}
              onChange={(e) => setActiveWindowDays(Number(e.target.value))}
            >
              <option value={1}>Last 24 hours</option>
              <option value={7}>Last 7 days</option>
              <option value={30}>Last 30 days</option>
            </select>
          </label>

          <button
            type="button"
            className="tr-btn tr-btn-secondary"
            onClick={fetchOverview}
            disabled={isLoading}
          >
            {isLoading ? 'Refreshing...' : 'Refresh'}
          </button>

          {onNavigateToFlags && (
            <button
              type="button"
              className="tr-btn tr-btn-primary"
              onClick={onNavigateToFlags}
            >
              Review Flags
            </button>
          )}
          {onNavigateToUsers && (
            <button type="button" className="tr-btn tr-btn-secondary" onClick={onNavigateToUsers}>
              Manage Users
            </button>
          )}
          {onNavigateToRooms && <button type="button" className="tr-btn tr-btn-secondary" onClick={onNavigateToRooms}>View Rooms</button>}
          {onNavigateToRaces && <button type="button" className="tr-btn tr-btn-secondary" onClick={onNavigateToRaces}>View Races</button>}
          {onNavigateToAuditLogs && <button type="button" className="tr-btn tr-btn-secondary" onClick={onNavigateToAuditLogs}>Audit Logs</button>}
        </div>
      </header>

      {error && (
        <div className="tr-alert tr-alert--error" role="alert">
          <span>{error}</span>
          <button type="button" className="tr-btn tr-btn-sm tr-btn-secondary" onClick={fetchOverview}>
            Retry
          </button>
        </div>
      )}

      {isLoading && !dashboard ? (
        <div className="tr-admin-card tr-state-box" role="status" aria-live="polite">
          <div className="tr-admin-spinner" aria-hidden="true" />
          <p>Loading platform statistics...</p>
        </div>
      ) : !overview ? (
        <div className="tr-admin-card tr-state-box">
          <p className="tr-empty-title">No dashboard data available</p>
        </div>
      ) : (
        <>
          <section className="tr-stats-grid" aria-label="Platform statistics">
            <StatCard
              label="Total Users"
              value={overview.users.totalUsers}
              subtitle={`${overview.users.bannedUsers} banned`}
            />
            <StatCard
              label={`Active Users (${overview.users.activeWindowDays}d)`}
              value={overview.users.activeUsersWindow}
              subtitle={`${overview.users.activeUsers24h} active in 24h`}
              tone="accent"
            />
            <StatCard
              label="Total Races"
              value={overview.races.totalRaces}
              subtitle={`${overview.races.completedRaces} completed`}
            />
            <StatCard
              label="Platform Avg Speed"
              value={`${overview.races.averagePlatformWpm} WPM`}
              subtitle={`${overview.races.averagePlatformAccuracy}% avg accuracy`}
              tone="success"
            />
            <StatCard
              label="Pending Flags"
              value={overview.flags.pending}
              subtitle={`${overview.flags.total} total (${overview.flags.resolved} resolved, ${overview.flags.dismissed} dismissed)`}
              tone={overview.flags.pending > 0 ? 'warning' : 'default'}
            />
            <StatCard
              label="Flagged Races"
              value={overview.races.flaggedRaces}
              subtitle="Excluded from public leaderboards"
              tone={overview.races.flaggedRaces > 0 ? 'danger' : 'default'}
            />
          </section>

          <section className="tr-activity-grid" aria-label="Recent platform activity">
            <article className="tr-admin-card">
              <div className="tr-card-head">
                <h2 className="tr-section-title">Recent Races</h2>
              </div>
              {!recentActivity || recentActivity.recentRaces.length === 0 ? (
                <div className="tr-state-box">
                  <p className="tr-empty-title">No races recorded yet</p>
                </div>
              ) : (
                <div className="tr-table-wrap">
                  <table className="tr-table">
                    <thead>
                      <tr>
                        <th>Player</th>
                        <th>WPM</th>
                        <th>Accuracy</th>
                        <th>Status</th>
                        <th>Time</th>
                      </tr>
                    </thead>
                    <tbody>
                      {recentActivity.recentRaces.map((race) => (
                        <tr key={race.raceResultId}>
                          <td>{(race.user && race.user.username) || 'Unknown'}</td>
                          <td>{race.wpm}</td>
                          <td>{race.accuracy}%</td>
                          <td>
                            <span
                              className={`tr-badge tr-badge--status-${
                                race.isFlagged ? 'flagged' : race.status
                              }`}
                            >
                              {race.isFlagged ? 'flagged' : race.status}
                            </span>
                          </td>
                          <td>{formatRelativeOrDate(race.timestamp)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </article>

            <article className="tr-admin-card">
              <div className="tr-card-head">
                <h2 className="tr-section-title">Recent Flags</h2>
                {onNavigateToFlags && (
                  <button
                    type="button"
                    className="tr-btn tr-btn-sm tr-btn-ghost"
                    onClick={onNavigateToFlags}
                  >
                    View all
                  </button>
                )}
              </div>
              {!recentActivity || recentActivity.recentFlags.length === 0 ? (
                <div className="tr-state-box">
                  <p className="tr-empty-title">No flagged content reported</p>
                </div>
              ) : (
                <ul className="tr-activity-list">
                  {recentActivity.recentFlags.map((flag) => (
                    <li key={flag.flagId} className="tr-activity-item">
                      <div>
                        <strong>
                          {(flag.targetUser && flag.targetUser.username) || flag.userId || 'Unknown'}
                        </strong>
                        <span className="tr-muted-text"> · {flag.reason}</span>
                      </div>
                      <div className="tr-activity-item__meta">
                        <span className={`tr-badge tr-badge--status-${flag.status}`}>
                          {flag.status}
                        </span>
                        <span className="tr-muted-text">
                          {formatRelativeOrDate(flag.createdAt)}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </article>
          </section>
        </>
      )}
    </main>
  );

  if (skipGuard) {
    return content;
  }

  return (
    <AdminGuard
      user={user}
      isLoading={isAuthLoading}
      onNavigateHome={onNavigateHome}
    >
      {content}
    </AdminGuard>
  );
}

export default AdminDashboardPage;
