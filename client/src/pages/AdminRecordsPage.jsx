import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AdminGuard } from '../components/admin/AdminGuard';
import { createAdminApi } from '../services/adminApi';
import '../styles/admin.css';

const PAGE_SIZE = 20;
const formatDate = (value) => value ? new Date(value).toLocaleString() : '—';

export function AdminRecordsPage({
  kind = 'rooms',
  user = null,
  isAuthLoading = false,
  adminApi: injectedApi = null,
}) {
  const navigate = useNavigate();
  const adminApi = useMemo(() => injectedApi || createAdminApi(), [injectedApi]);
  const [searchInput, setSearchInput] = useState('');
  const [query, setQuery] = useState({ search: '', page: 1, status: '' });
  const [records, setRecords] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, totalPages: 1, total: 0 });
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const isRooms = kind === 'rooms';

  const load = useCallback(async () => {
    setIsLoading(true);
    setError('');
    try {
      const result = isRooms
        ? await adminApi.listRooms({ ...query, limit: PAGE_SIZE })
        : kind === 'audit'
          ? await adminApi.listAuditLogs({ targetId: query.search, page: query.page, limit: PAGE_SIZE })
          : await adminApi.listCompletedRaces({ search: query.search, page: query.page, limit: PAGE_SIZE });
      setRecords(isRooms ? result.rooms : kind === 'audit' ? result.logs : result.races);
      setPagination(result.pagination);
    } catch (err) {
      setError(err.message || `Could not load ${isRooms ? 'rooms' : kind === 'audit' ? 'audit logs' : 'races'}.`);
    } finally {
      setIsLoading(false);
    }
  }, [adminApi, isRooms, kind, query]);

  useEffect(() => {
    if (user && String(user.role || '').toUpperCase() === 'ADMIN') load();
  }, [load, user]);

  const submitSearch = (event) => {
    event.preventDefault();
    setQuery({ ...query, search: searchInput.trim(), page: 1 });
  };

  const isAudit = kind === 'audit';
  const title = isRooms ? 'Rooms' : isAudit ? 'Audit logs' : 'Completed races';

  const content = (
    <main className="tr-admin-page">
      <header className="tr-admin-header">
        <div>
          <h1>{title}</h1>
          <p className="tr-section-subtitle">Read-only operational records from MongoDB.</p>
        </div>
        <div className="tr-admin-header__actions">
          <button className="tr-btn tr-btn-secondary" type="button" onClick={() => navigate('/admin')}>Dashboard</button>
          <button className="tr-btn tr-btn-secondary" type="button" onClick={() => navigate('/admin/rooms')}>Rooms</button>
          <button className="tr-btn tr-btn-secondary" type="button" onClick={() => navigate('/admin/races')}>Races</button>
          <button className="tr-btn tr-btn-secondary" type="button" onClick={() => navigate('/admin/audit-logs')}>Audit Logs</button>
        </div>
      </header>

      <section className="tr-admin-card">
        <form className="tr-admin-header__actions" onSubmit={submitSearch}>
          <label className="tr-filter-field">
            <span>{isRooms ? 'Search code, host, or participant' : isAudit ? 'Filter by target ID' : 'Search race ID or prompt'}</span>
            <input value={searchInput} onChange={(event) => setSearchInput(event.target.value)} />
          </label>
          {isRooms && <label className="tr-filter-field">
            <span>Room status</span>
            <select value={query.status} onChange={(event) => setQuery({ ...query, status: event.target.value, page: 1 })}>
              <option value="">All statuses</option><option value="waiting">Waiting</option><option value="countdown">Countdown</option><option value="racing">Racing</option><option value="finished">Finished</option>
            </select>
          </label>}
          <button className="tr-btn tr-btn-primary" type="submit">Search</button>
          <button className="tr-btn tr-btn-secondary" type="button" onClick={load} disabled={isLoading}>Refresh</button>
        </form>
      </section>

      {error && <div className="tr-alert tr-alert--error" role="alert">{error}</div>}
      <section className="tr-admin-card" aria-live="polite">
        <div className="tr-card-head"><h2 className="tr-section-title">{pagination.total} records</h2></div>
        {isLoading ? <div className="tr-state-box" role="status">Loading records…</div> : records.length === 0 ? (
          <div className="tr-state-box"><p className="tr-empty-title">No records found</p></div>
        ) : isRooms ? (
          <div className="tr-table-wrap"><table className="tr-table">
            <thead><tr><th>Room</th><th>Mode</th><th>Status</th><th>Host</th><th>Players</th><th>Updated</th></tr></thead>
            <tbody>{records.map((room) => <tr key={room.roomId}>
              <td>{room.code}</td><td>{room.mode}</td><td>{room.status}</td><td>{room.hostId}</td>
              <td>{room.racers.length}/{room.maxRacers}: {room.racers.map((racer) => racer.username).join(', ') || '—'}</td>
              <td>{formatDate(room.updatedAt)}</td>
            </tr>)}</tbody>
          </table></div>
        ) : isAudit ? (
          <div className="tr-table-wrap"><table className="tr-table">
            <thead><tr><th>Time</th><th>Administrator</th><th>Action</th><th>Target</th><th>Details</th></tr></thead>
            <tbody>{records.map((entry) => <tr key={String(entry._id)}>
              <td>{formatDate(entry.createdAt)}</td><td>{entry.actorId}</td><td>{entry.action}</td>
              <td>{entry.targetType}: {entry.targetId}</td><td>{JSON.stringify(entry.details || {})}</td>
            </tr>)}</tbody>
          </table></div>
        ) : (
          <div className="tr-table-wrap"><table className="tr-table">
            <thead><tr><th>Race</th><th>Room</th><th>Finished</th><th>Player results</th></tr></thead>
            <tbody>{records.map((race) => <tr key={race.raceId}>
              <td><code>{race.raceId}</code><div className="tr-muted-text">{race.targetText}</div></td>
              <td><code>{race.roomId || '—'}</code></td><td>{formatDate(race.endedAt)}</td>
              <td>{race.results.length === 0 ? 'No embedded results' : race.results.map((result) => (
                <div key={`${race.raceId}:${result.userId}`}>
                  #{result.placement || '—'} · {result.userId} · {result.netWpm} WPM · {result.accuracy}%{result.isFlagged ? ' · flagged' : ''}
                </div>
              ))}</td>
            </tr>)}</tbody>
          </table></div>
        )}
        <div className="tr-admin-pagination">
          <button className="tr-btn tr-btn-sm tr-btn-secondary" type="button" disabled={isLoading || pagination.page <= 1} onClick={() => setQuery({ ...query, page: query.page - 1 })}>Previous</button>
          <span>Page {pagination.page} of {pagination.totalPages}</span>
          <button className="tr-btn tr-btn-sm tr-btn-secondary" type="button" disabled={isLoading || pagination.page >= pagination.totalPages} onClick={() => setQuery({ ...query, page: query.page + 1 })}>Next</button>
        </div>
      </section>
    </main>
  );

  return <AdminGuard user={user} isLoading={isAuthLoading} onNavigateHome={() => navigate('/admin/login')}>{content}</AdminGuard>;
}

export default AdminRecordsPage;
