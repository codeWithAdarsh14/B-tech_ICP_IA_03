import React, { useMemo, useState } from 'react';
import { createAdminApi } from './services/adminApi';
import { AdminDashboardPage } from './pages/AdminDashboardPage';
import { FlagReviewPage } from './pages/FlagReviewPage';

const DEV_ADMIN_USER = {
  _id: 'seed_admin_mod',
  username: 'admin_mod',
  displayName: 'Seed Moderator',
  role: 'admin',
  isAdmin: true,
};

export function App() {
  const [activeTab, setActiveTab] = useState('dashboard');

  const adminApi = useMemo(
    () =>
      createAdminApi({
        getToken: () =>
          (typeof window !== 'undefined' && window.localStorage.getItem('token')) ||
          'dev-admin-preview-token',
      }),
    []
  );

  return (
    <div>
      <nav
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '12px 20px',
          background: '#162032',
          borderBottom: '1px solid #334155',
          color: '#f8fafc',
        }}
      >
        <strong>TypeRace Admin Portal</strong>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button
            type="button"
            className={`tr-btn tr-btn-sm ${activeTab === 'dashboard' ? 'tr-btn-primary' : 'tr-btn-secondary'}`}
            onClick={() => setActiveTab('dashboard')}
          >
            Admin Dashboard
          </button>
          <button
            type="button"
            className={`tr-btn tr-btn-sm ${activeTab === 'flags' ? 'tr-btn-primary' : 'tr-btn-secondary'}`}
            onClick={() => setActiveTab('flags')}
          >
            Flag Review
          </button>
        </div>
      </nav>

      {activeTab === 'dashboard' ? (
        <AdminDashboardPage
          user={DEV_ADMIN_USER}
          adminApi={adminApi}
          onNavigateToFlags={() => setActiveTab('flags')}
        />
      ) : (
        <FlagReviewPage
          user={DEV_ADMIN_USER}
          adminApi={adminApi}
          onNavigateDashboard={() => setActiveTab('dashboard')}
        />
      )}
    </div>
  );
}

export default App;
