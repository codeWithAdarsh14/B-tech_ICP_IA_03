import React, { useCallback, useEffect, useState } from 'react';
import { Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { Navbar } from './components/Navbar';
import { useRace } from './hooks/useRace';
import { AdminDashboardPage } from './pages/AdminDashboardPage';
import { AdminLoginPage } from './pages/AdminLoginPage';
import { AdminUsersPage } from './pages/AdminUsersPage';
import { AdminRecordsPage } from './pages/AdminRecordsPage';
import { AuthPage } from './pages/AuthPage';
import { FlagReviewPage } from './pages/FlagReviewPage';
import { HomePage } from './pages/HomePage';
import { LeaderboardPage } from './pages/LeaderboardPage';
import { ProfilePage } from './pages/ProfilePage';
import { RacePage } from './pages/RacePage';
import {
  authApi,
  clearAuthSession,
  getStoredToken,
  getStoredUser,
} from './services/apiClient';
import { connectSocket, disconnectSocket, updateSocketAuth } from './socket';

export function App() {
  const navigate = useNavigate();
  const [user, setUser] = useState(() => getStoredUser());
  const [isAuthLoading, setIsAuthLoading] = useState(() => Boolean(getStoredToken()));

  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setIsAuthLoading(false);
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const currentUser = await authApi.getMe();
        if (!cancelled) {
          setUser(currentUser);
          connectSocket(getStoredToken());
        }
      } catch (_err) {
        if (!cancelled) {
          clearAuthSession();
          setUser(null);
          disconnectSocket();
        }
      } finally {
        if (!cancelled) {
          setIsAuthLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const handleAuthSuccess = useCallback((nextUser, nextToken) => {
    setUser(nextUser || getStoredUser());
    updateSocketAuth(nextToken || getStoredToken());
    connectSocket(nextToken || getStoredToken());
  }, []);

  const handleStartGuest = useCallback(
    async (username) => {
      const data = await authApi.createGuest(username);
      handleAuthSuccess(data.user, data.accessToken);
      return data.user;
    },
    [handleAuthSuccess]
  );

  const handleLogout = useCallback(async () => {
    await authApi.logout();
    setUser(null);
    updateSocketAuth(null);
    disconnectSocket();
  }, []);

  const raceController = useRace({
    user,
    autoConnect: Boolean(user && getStoredToken()),
  });

  return (
    <div className="tr-app-shell">
      <Navbar
        user={user}
        connectionStatus={raceController.connectionStatus}
        activeRoomCode={raceController.room?.code || null}
        onLogout={handleLogout}
      />

      {isAuthLoading ? (
        <main className="tr-page">
          <div className="tr-card tr-state-box" role="status">
            <div className="tr-spinner" aria-hidden="true" />
            <p className="tr-muted">Restoring your TypeRace session...</p>
          </div>
        </main>
      ) : (
        <Routes>
          <Route
            path="/"
            element={
              <HomePage
                user={user}
                raceController={raceController}
                onStartGuest={handleStartGuest}
              />
            }
          />
          <Route
            path="/race"
            element={
              <RacePage
                user={user}
                raceController={raceController}
                onStartGuest={handleStartGuest}
              />
            }
          />
          <Route
            path="/race/:roomCode"
            element={
              <RacePage
                user={user}
                raceController={raceController}
                onStartGuest={handleStartGuest}
              />
            }
          />
          <Route path="/leaderboard" element={<LeaderboardPage user={user} />} />
          <Route path="/profile" element={<ProfilePage user={user} />} />
          <Route path="/profile/:userId" element={<ProfilePage user={user} />} />
          <Route
            path="/auth"
            element={<AuthPage user={user} onAuthSuccess={handleAuthSuccess} />}
          />
          <Route
            path="/admin/login"
            element={<AdminLoginPage user={user} onAuthSuccess={handleAuthSuccess} />}
          />
          <Route
            path="/admin"
            element={
              <AdminDashboardPage
                user={user}
                isAuthLoading={isAuthLoading}
                onNavigateToFlags={() => navigate('/admin/flags')}
                onNavigateToUsers={() => navigate('/admin/users')}
                onNavigateToRooms={() => navigate('/admin/rooms')}
                onNavigateToRaces={() => navigate('/admin/races')}
                onNavigateToAuditLogs={() => navigate('/admin/audit-logs')}
                onNavigateHome={() => navigate('/')}
              />
            }
          />
          <Route
            path="/admin/users"
            element={<AdminUsersPage user={user} isAuthLoading={isAuthLoading} />}
          />
          <Route
            path="/admin/rooms"
            element={<AdminRecordsPage kind="rooms" user={user} isAuthLoading={isAuthLoading} />}
          />
          <Route
            path="/admin/races"
            element={<AdminRecordsPage kind="races" user={user} isAuthLoading={isAuthLoading} />}
          />
          <Route
            path="/admin/audit-logs"
            element={<AdminRecordsPage kind="audit" user={user} isAuthLoading={isAuthLoading} />}
          />
          <Route
            path="/admin/flags"
            element={
              <FlagReviewPage
                user={user}
                isAuthLoading={isAuthLoading}
                onNavigateDashboard={() => navigate('/admin')}
                onNavigateHome={() => navigate('/')}
              />
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      )}
    </div>
  );
}

export default App;
