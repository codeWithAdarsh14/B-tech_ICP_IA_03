import React, { useState } from 'react';
import { Link, NavLink } from 'react-router-dom';

function getUserId(user) {
  if (!user) return null;
  return user.userId || user.id || user._id || user.guestId || null;
}

export function Navbar({
  user = null,
  connectionStatus = 'disconnected',
  activeRoomCode = null,
  onLogout = null,
}) {
  const [menuOpen, setMenuOpen] = useState(false);

  const isAdmin =
    user &&
    (user.role === 'ADMIN' || user.role === 'admin' || user.isAdmin === true);
  const isGuest = Boolean(user && (user.isGuest || user.role === 'GUEST'));
  const userId = getUserId(user);

  const closeMenu = () => setMenuOpen(false);

  return (
    <header className="tr-navbar">
      <div className="tr-navbar__inner">
        <div className="tr-navbar__left">
          <Link to="/" className="tr-brand" onClick={closeMenu}>
            <span className="tr-brand__mark" aria-hidden="true">
              ⚡
            </span>
            <span className="tr-brand__text">
              Type<strong>Race</strong>
            </span>
          </Link>

          <span
            className={`tr-conn-pill tr-conn-pill--${connectionStatus}`}
            title={`Realtime server status: ${connectionStatus}`}
          >
            <span className="tr-conn-pill__dot" aria-hidden="true" />
            <span>{connectionStatus}</span>
          </span>
        </div>

        <button
          type="button"
          className="tr-navbar__toggle"
          aria-expanded={menuOpen}
          aria-label="Toggle navigation menu"
          onClick={() => setMenuOpen((prev) => !prev)}
        >
          {menuOpen ? '✕' : '☰'}
        </button>

        <nav
          className={`tr-navbar__nav ${menuOpen ? 'is-open' : ''}`}
          aria-label="Primary navigation"
        >
          <NavLink
            to="/"
            end
            className={({ isActive }) => `tr-nav-link ${isActive ? 'is-active' : ''}`}
            onClick={closeMenu}
          >
            Lobby
          </NavLink>
          <NavLink
            to={activeRoomCode ? `/race/${activeRoomCode}` : '/race'}
            className={({ isActive }) => `tr-nav-link ${isActive ? 'is-active' : ''}`}
            onClick={closeMenu}
          >
            Arena{activeRoomCode ? ` (${activeRoomCode})` : ''}
          </NavLink>
          <NavLink
            to="/leaderboard"
            className={({ isActive }) => `tr-nav-link ${isActive ? 'is-active' : ''}`}
            onClick={closeMenu}
          >
            Leaderboards
          </NavLink>
          <NavLink
            to={userId ? '/profile' : '/auth'}
            className={({ isActive }) => `tr-nav-link ${isActive ? 'is-active' : ''}`}
            onClick={closeMenu}
          >
            Profile
          </NavLink>
          {!isGuest && user && <NavLink to="/history" className={({ isActive }) => `tr-nav-link ${isActive ? 'is-active' : ''}`} onClick={closeMenu}>Race History</NavLink>}
          {!isGuest && user && <NavLink to="/achievements" className={({ isActive }) => `tr-nav-link ${isActive ? 'is-active' : ''}`} onClick={closeMenu}>Achievements</NavLink>}
          {isAdmin && (
            <NavLink
              to="/admin"
              className={({ isActive }) => `tr-nav-link ${isActive ? 'is-active' : ''}`}
              onClick={closeMenu}
            >
              Admin
            </NavLink>
          )}

          <div className="tr-navbar__auth">
            {user ? (
              <>
                <span className="tr-user-pill">
                  <span>{user.username || user.displayName || 'Player'}</span>
                  {isGuest && <span className="tr-badge tr-badge--muted">GUEST</span>}
                </span>
                {isGuest && (
                  <Link
                    to="/auth?mode=upgrade"
                    className="tr-btn tr-btn-sm tr-btn-primary"
                    onClick={closeMenu}
                  >
                    Upgrade
                  </Link>
                )}
                {onLogout && (
                  <button
                    type="button"
                    className="tr-btn tr-btn-sm tr-btn-secondary"
                    onClick={() => {
                      closeMenu();
                      onLogout();
                    }}
                  >
                    Sign Out
                  </button>
                )}
              </>
            ) : (
              <Link
                to="/auth"
                className="tr-btn tr-btn-sm tr-btn-primary"
                onClick={closeMenu}
              >
                Sign In
              </Link>
            )}
          </div>
        </nav>
      </div>
    </header>
  );
}

export default Navbar;
