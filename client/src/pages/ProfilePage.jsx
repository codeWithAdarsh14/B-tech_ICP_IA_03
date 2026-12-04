import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { KeyHeatmap } from '../components/KeyHeatmap';
import { statsApi } from '../services/apiClient';
import { loadSavedKeyHeatmap } from '../utils/keyHeatmapStorage';

export function ProfilePage({ user = null }) {
  const { userId: paramUserId } = useParams();
  const currentUserId = user?.userId || user?.id || user?._id || user?.guestId || null;
  const targetUserId = paramUserId || currentUserId;
  const isOwnProfile = !paramUserId || (currentUserId && paramUserId === currentUserId);
  const isGuest = Boolean(isOwnProfile && user && (user.isGuest || user.role === 'GUEST'));

  const [profileData, setProfileData] = useState(null);
  const [activityHeatmap, setActivityHeatmap] = useState(null);
  const [raceHistory, setRaceHistory] = useState(null);
  const [achievements, setAchievements] = useState([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState(null);

  const localKeyHeatmap = useMemo(
    () => (isOwnProfile ? loadSavedKeyHeatmap(currentUserId) : {}),
    [currentUserId, isOwnProfile]
  );

  const fetchStats = useCallback(async () => {
    if (!targetUserId || isGuest) {
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      const baseRequests = [
        isOwnProfile ? statsApi.getMyStats() : statsApi.getProfileStats(targetUserId),
        isOwnProfile ? statsApi.getMyHeatmap({ days: 90 }) : statsApi.getProfileHeatmap(targetUserId, { days: 90 }),
      ];
      if (isOwnProfile && !isGuest) baseRequests.push(statsApi.getMyRaceHistory({ limit: 5 }), statsApi.getMyAchievements());
      const [statsRes, heatmapRes, historyRes, achievementRes] = await Promise.all(baseRequests);
      setProfileData(statsRes);
      setActivityHeatmap(heatmapRes);
      setRaceHistory(historyRes || null);
      setAchievements(achievementRes?.achievements || []);
    } catch (err) {
      setError(err.message || 'Unable to load server profile statistics.');
    } finally {
      setIsLoading(false);
    }
  }, [isGuest, isOwnProfile, targetUserId]);

  useEffect(() => {
    fetchStats();
  }, [fetchStats]);

  if (!targetUserId) {
    return (
      <main className="tr-page">
        <section className="tr-card tr-state-box">
          <h2>Sign in to view your profile</h2>
          <p className="tr-muted">
            Create an account or play a race to inspect your WPM trends and per-key heatmap.
          </p>
          <Link to="/auth" className="tr-btn tr-btn-primary">
            Sign In / Register
          </Link>
        </section>
      </main>
    );
  }

  const rawStats = profileData?.statistics || profileData?.stats || null;
  const stats = rawStats ? {
    ...rawStats,
    bestWpm: rawStats.bestWpm ?? rawStats.highestWpm ?? 0,
    completedRaces: rawStats.completedRaces ?? rawStats.totalRacesCompleted ?? 0,
    totalRaces: rawStats.totalRaces ?? rawStats.totalRacesPlayed ?? 0,
  } : null;
  const displayUser = profileData?.user || user || { username: targetUserId };
  const activityDays = Array.isArray(activityHeatmap?.days) ? activityHeatmap.days : [];

  return (
    <main className="tr-page">
      <div className="tr-arena-header">
        <div>
          <span className="tr-eyebrow">Racer Profile</span>
          <h1>{displayUser.displayName || displayUser.username || 'Racer'}</h1>
          <p className="tr-muted">
            {isGuest
              ? 'Guest session — local keystroke telemetry is saved in your browser.'
              : `@${displayUser.username || targetUserId}`}
          </p>
        </div>

        <div className="tr-arena-header__meta">
          {isGuest && (
            <Link to="/auth?mode=upgrade" className="tr-btn tr-btn-primary">
              Upgrade to Permanent Account
            </Link>
          )}
          <Link to="/" className="tr-btn tr-btn-secondary">
            Back to Lobby
          </Link>
        </div>
      </div>

      {error && (
        <div className="tr-banner tr-banner--warn" role="alert">
          <span>{error}</span>
          <button
            type="button"
            className="tr-btn tr-btn-sm tr-btn-secondary"
            onClick={fetchStats}
          >
            Retry
          </button>
        </div>
      )}

      {isLoading && (
        <div className="tr-card tr-state-box" role="status">
          <div className="tr-spinner" aria-hidden="true" />
          <p className="tr-muted">Loading profile telemetry...</p>
        </div>
      )}

      {stats && (
        <section className="tr-stats-grid" aria-label="Career typing statistics">
          <div className="tr-card tr-stat-card">
            <span className="tr-muted">Best Speed</span>
            <strong className="tr-stat-card__value tr-text-primary">
              {stats.bestWpm ?? 0} WPM
            </strong>
            <span className="tr-muted">Raw peak: {stats.bestRawWpm ?? 0} WPM</span>
          </div>
          <div className="tr-card tr-stat-card">
            <span className="tr-muted">Average Speed</span>
            <strong className="tr-stat-card__value">{stats.averageWpm ?? 0} WPM</strong>
            <span className="tr-muted">
              Avg accuracy: {Number(stats.averageAccuracy ?? 0).toFixed(1)}%
            </span>
          </div>
          <div className="tr-card tr-stat-card">
            <span className="tr-muted">Completed Races</span>
            <strong className="tr-stat-card__value">{stats.completedRaces ?? 0}</strong>
            <span className="tr-muted">Total entered: {stats.totalRaces ?? 0}</span>
          </div>
          <div className="tr-card tr-stat-card">
            <span className="tr-muted">Global Rank</span>
            <strong className="tr-stat-card__value tr-text-success">
              {stats.allTimeRank ? `#${stats.allTimeRank}` : 'Unranked'}
            </strong>
            <span className="tr-muted">
              Daily: {stats.dailyRank ? `#${stats.dailyRank}` : '—'}
            </span>
          </div>
          <div className="tr-card tr-stat-card"><span className="tr-muted">Best Accuracy</span><strong className="tr-stat-card__value tr-text-success">{Number(stats.bestAccuracy ?? 0).toFixed(1)}%</strong><span className="tr-muted">Highest verified accuracy</span></div>
          <div className="tr-card tr-stat-card"><span className="tr-muted">Race Wins</span><strong className="tr-stat-card__value">{stats.totalWins ?? 0}</strong><span className="tr-muted">First place finishes</span></div>
          <div className="tr-card tr-stat-card"><span className="tr-muted">Total Score</span><strong className="tr-stat-card__value">{stats.totalScore ?? 0}</strong><span className="tr-muted">From valid completed races</span></div>
          <div className="tr-card tr-stat-card"><span className="tr-muted">Best Race Score</span><strong className="tr-stat-card__value">{stats.bestScore ?? 0}</strong><span className="tr-muted">Personal high</span></div>
          <div className="tr-card tr-stat-card"><span className="tr-muted">Fastest Passage</span><strong className="tr-stat-card__value">{stats.fastestComparableTimeMs ? `${(stats.fastestComparableTimeMs / 1000).toFixed(2)}s` : '—'}</strong><span className="tr-muted">Same passage only</span></div>
        </section>
      )}

      {isOwnProfile && !isGuest && <div className="tr-profile-shortcuts"><Link className="tr-btn tr-btn-secondary" to="/history">View race history</Link><Link className="tr-btn tr-btn-secondary" to="/achievements">View achievements</Link></div>}

      {isOwnProfile && !isGuest && raceHistory?.entries?.length > 0 && <section className="tr-card tr-profile-section"><div className="tr-arena-header"><h2>Recent races</h2><Link to="/history">Full history</Link></div><div className="tr-table-wrap"><table className="tr-table"><thead><tr><th>Race</th><th>Place</th><th>Net WPM</th><th>Accuracy</th><th>Score</th></tr></thead><tbody>{raceHistory.entries.slice(0, 5).map((row) => <tr key={row.raceId}><td>{row.completedAt ? new Date(row.completedAt).toLocaleDateString() : '—'}</td><td>{row.placement ? `#${row.placement}` : '—'}</td><td>{Number(row.netWpm || 0).toFixed(1)}</td><td>{Number(row.accuracy || 0).toFixed(1)}%</td><td>{row.score ?? 0}</td></tr>)}</tbody></table></div></section>}

      {isOwnProfile && !isGuest && achievements.some((item) => item.unlocked) && <section className="tr-card tr-profile-section"><div className="tr-arena-header"><h2>Unlocked achievements</h2><Link to="/achievements">All achievements</Link></div><div className="tr-achievement-notice">{achievements.filter((item) => item.unlocked).slice(0, 6).map((item) => <span key={item.key}>{item.title}</span>)}</div></section>}

      {activityDays.length > 0 && (
        <section className="tr-card" aria-label="Daily race activity">
          <div className="tr-key-heatmap__header">
            <div>
              <h3 className="tr-card-title">Recent Race Activity (Last 90 Days)</h3>
              <p className="tr-muted">
                Active days: {activityHeatmap?.summary?.activeDays ?? 0} · Current streak:{' '}
                {activityHeatmap?.summary?.currentStreak ?? 0}d
              </p>
            </div>
          </div>
          <div className="tr-activity-grid">
            {activityDays.map((day) => (
              <div
                key={day.date}
                className={`tr-activity-cell tr-activity-cell--lvl-${day.level || 0}`}
                title={`${day.date}: ${day.count} race(s), avg ${day.averageWpm || 0} WPM`}
              />
            ))}
          </div>
        </section>
      )}

      {isOwnProfile && (
        <KeyHeatmap
          keyStats={localKeyHeatmap}
          title="Cumulative Key Accuracy Heatmap"
          subtitle="Aggregated per-key accuracy and mistyped keys from your completed races."
        />
      )}
    </main>
  );
}

export default ProfilePage;
