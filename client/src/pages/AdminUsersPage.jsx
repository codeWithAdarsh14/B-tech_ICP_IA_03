import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AdminGuard } from '../components/admin/AdminGuard';
import { createAdminApi } from '../services/adminApi';
import '../styles/admin.css';

const PAGE_SIZE = 20;

export function AdminUsersPage({ user = null, isAuthLoading = false, adminApi: injectedApi = null }) {
  const navigate = useNavigate();
  const adminApi = useMemo(() => injectedApi || createAdminApi(), [injectedApi]);
  const [filters, setFilters] = useState({ search: '', role: '', status: '' });
  const [query, setQuery] = useState({ search: '', role: '', status: '', page: 1 });
  const [data, setData] = useState({ users: [], pagination: { page: 1, totalPages: 1, total: 0 } });
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [busyUserId, setBusyUserId] = useState('');

  const loadUsers = useCallback(async () => {
    setIsLoading(true);
    setError('');
    try {
      const result = await adminApi.listUsers({ ...query, limit: PAGE_SIZE });
      setData(result);
    } catch (err) {
      setError(err.message || 'Could not load user accounts.');
    } finally {
      setIsLoading(false);
    }
  }, [adminApi, query]);

  useEffect(() => {
    if (user && String(user.role || '').toUpperCase() === 'ADMIN') loadUsers();
  }, [loadUsers, user]);

  const applyFilters = (event) => {
    event.preventDefault();
    setQuery({ ...filters, page: 1 });
  };

  const changeStatus = async (account) => {
    const id = String(account.id || account._id || '');
    const isBanned = account.isBanned || account.status === 'BANNED';
    const nextStatus = account.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
    const actionLabel = isBanned ? 'unban' : nextStatus === 'ACTIVE' ? 'reactivate' : 'suspend';
    if (!id || !window.confirm(`Confirm you want to ${actionLabel} ${account.username}?`)) return;

    setBusyUserId(id);
    setError('');
    try {
      if (isBanned) {
        await adminApi.unbanUser(id);
      } else {
        await adminApi.updateUserStatus(id, {
          status: nextStatus,
          reason: nextStatus === 'SUSPENDED' ? 'Administrator action' : undefined,
        });
      }
      await loadUsers();
    } catch (err) {
      setError(err.message || 'Could not update this account.');
    } finally {
      setBusyUserId('');
    }
  };

  const content = (
    <main className="tr-admin-page">
      <header className="tr-admin-header">
        <div>
          <h1>User management</h1>
          <p className="tr-section-subtitle">Search accounts and manage their access status.</p>
        </div>
        <button className="tr-btn tr-btn-secondary" type="button" onClick={() => navigate('/admin')}>
          Dashboard
        </button>
      </header>

      <section className="tr-admin-card">
        <form className="tr-admin-header__actions" onSubmit={applyFilters}>
          <label className="tr-filter-field">
            <span>Username or email</span>
            <input value={filters.search} onChange={(event) => setFilters({ ...filters, search: event.target.value })} />
          </label>
          <label className="tr-filter-field">
            <span>Role</span>
            <select value={filters.role} onChange={(event) => setFilters({ ...filters, role: event.target.value })}>
              <option value="">All roles</option><option value="RACER">Racer</option><option value="ADMIN">Admin</option>
            </select>
          </label>
          <label className="tr-filter-field">
            <span>Status</span>
            <select value={filters.status} onChange={(event) => setFilters({ ...filters, status: event.target.value })}>
              <option value="">All statuses</option><option value="ACTIVE">Active</option><option value="SUSPENDED">Suspended</option><option value="BANNED">Banned</option>
            </select>
          </label>
          <button className="tr-btn tr-btn-primary" type="submit">Search</button>
        </form>
      </section>

      {error && <div className="tr-alert tr-alert--error" role="alert">{error}</div>}
      <section className="tr-admin-card" aria-live="polite">
        <div className="tr-card-head"><h2 className="tr-section-title">Accounts ({data.pagination.total})</h2></div>
        {isLoading ? <div className="tr-state-box" role="status">Loading accounts…</div> : data.users.length === 0 ? (
          <div className="tr-state-box"><p className="tr-empty-title">No matching accounts</p></div>
        ) : (
          <div className="tr-table-wrap"><table className="tr-table">
            <thead><tr><th>Username</th><th>Email</th><th>Role</th><th>Status</th><th>Joined</th><th>Access</th></tr></thead>
            <tbody>{data.users.map((account) => {
              const id = String(account.id || account._id || '');
              const isBanned = account.isBanned || account.status === 'BANNED';
              const nextStatus = account.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
              return <tr key={id}>
                <td>{account.username}</td><td>{account.email}</td><td>{account.role}</td>
                <td>{isBanned ? 'BANNED' : account.status}</td>
                <td>{account.createdAt ? new Date(account.createdAt).toLocaleDateString() : '—'}</td>
                <td><button className="tr-btn tr-btn-sm tr-btn-secondary" type="button" disabled={busyUserId === id} onClick={() => changeStatus(account)}>
                  {busyUserId === id ? 'Saving…' : isBanned ? 'Unban' : nextStatus === 'ACTIVE' ? 'Reactivate' : 'Suspend'}
                </button></td>
              </tr>;
            })}</tbody>
          </table></div>
        )}
        <div className="tr-admin-pagination">
          <button className="tr-btn tr-btn-sm tr-btn-secondary" type="button" disabled={isLoading || data.pagination.page <= 1} onClick={() => setQuery({ ...query, page: query.page - 1 })}>Previous</button>
          <span>Page {data.pagination.page} of {data.pagination.totalPages}</span>
          <button className="tr-btn tr-btn-sm tr-btn-secondary" type="button" disabled={isLoading || data.pagination.page >= data.pagination.totalPages} onClick={() => setQuery({ ...query, page: query.page + 1 })}>Next</button>
        </div>
      </section>
    </main>
  );

  return <AdminGuard user={user} isLoading={isAuthLoading} onNavigateHome={() => navigate('/admin/login')}>{content}</AdminGuard>;
}

export default AdminUsersPage;
