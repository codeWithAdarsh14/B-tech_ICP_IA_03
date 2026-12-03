import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { authApi } from '../services/apiClient';
import { getAuthErrorMessage } from '../utils/authError';

export function AuthPage({ user = null, onAuthSuccess }) {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const isGuestUser = Boolean(user && (user.isGuest || user.role === 'GUEST'));
  const initialMode =
    searchParams.get('mode') === 'upgrade' && isGuestUser ? 'upgrade' : 'login';

  const [mode, setMode] = useState(initialMode); // 'login' | 'register' | 'upgrade' | 'guest'
  const [identifier, setIdentifier] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (searchParams.get('mode') === 'upgrade' && isGuestUser) {
      setMode('upgrade');
    }
  }, [isGuestUser, searchParams]);

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError(null);
    setIsSubmitting(true);

    try {
      let data;
      if (mode === 'login') {
        data = await authApi.login({ identifier: identifier.trim(), password });
      } else if (mode === 'register') {
        data = await authApi.register({
          username: username.trim(),
          email: email.trim(),
          password,
        });
      } else if (mode === 'upgrade') {
        data = await authApi.upgradeGuest({
          username: username.trim(),
          email: email.trim(),
          password,
        });
      } else {
        data = await authApi.createGuest(username.trim() || undefined);
      }

      if (typeof onAuthSuccess === 'function') {
        onAuthSuccess(data.user, data.accessToken);
      }
      navigate('/');
    } catch (err) {
      setError(getAuthErrorMessage(err, mode));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <main className="tr-page tr-page--narrow">
      <section className="tr-card tr-auth-card">
        <span className="tr-eyebrow">Player Account</span>
        <h1>
          {mode === 'login' && 'Sign In to TypeRace'}
          {mode === 'register' && 'Create Racer Account'}
          {mode === 'upgrade' && 'Upgrade Guest Session'}
          {mode === 'guest' && 'Quick Guest Entry'}
        </h1>

        <div className="tr-segmented tr-segmented--wrap" role="tablist">
          <button
            type="button"
            className={`tr-segmented__btn ${mode === 'login' ? 'is-active' : ''}`}
            onClick={() => {
              setMode('login');
              setError(null);
            }}
          >
            Sign In
          </button>
          <button
            type="button"
            className={`tr-segmented__btn ${mode === 'register' ? 'is-active' : ''}`}
            onClick={() => {
              setMode('register');
              setError(null);
            }}
          >
            Register
          </button>
          <button
            type="button"
            className={`tr-segmented__btn ${mode === 'guest' ? 'is-active' : ''}`}
            onClick={() => {
              setMode('guest');
              setError(null);
            }}
          >
            Guest
          </button>
          {isGuestUser && (
            <button
              type="button"
              className={`tr-segmented__btn ${mode === 'upgrade' ? 'is-active' : ''}`}
              onClick={() => {
                setMode('upgrade');
                setError(null);
              }}
            >
              Upgrade Guest
            </button>
          )}
        </div>

        {error && (
          <div className="tr-banner tr-banner--error" role="alert">
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="tr-stack">
          {mode === 'login' && (
            <label className="tr-field">
              <span>Email or Username</span>
              <input
                type="text"
                required
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="alice@example.com or alice_types"
              />
            </label>
          )}

          {(mode === 'register' || mode === 'upgrade' || mode === 'guest') && (
            <label className="tr-field">
              <span>Username {mode === 'guest' ? '(optional)' : ''}</span>
              <input
                type="text"
                required={mode !== 'guest'}
                minLength={mode === 'guest' ? undefined : 3}
                maxLength={24}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="swift_typer"
              />
            </label>
          )}

          {(mode === 'register' || mode === 'upgrade') && (
            <label className="tr-field">
              <span>Email</span>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
              />
            </label>
          )}

          {mode !== 'guest' && (
            <label className="tr-field">
              <span>Password</span>
              <input
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 8 characters"
              />
            </label>
          )}

          <button
            type="submit"
            className="tr-btn tr-btn-primary tr-btn-lg"
            disabled={isSubmitting}
          >
            {isSubmitting
              ? 'Submitting...'
              : mode === 'login'
                ? 'Sign In'
                : mode === 'register'
                  ? 'Create Account'
                  : mode === 'upgrade'
                    ? 'Upgrade Account'
                    : 'Enter as Guest'}
          </button>
        </form>
      </section>
    </main>
  );
}

export default AuthPage;
