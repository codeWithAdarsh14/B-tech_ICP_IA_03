import React, { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { authApi } from '../services/apiClient';
import '../styles/admin.css';

export function AdminLoginPage({ user = null, onAuthSuccess = null }) {
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const isAdmin = String(user?.role || '').toUpperCase() === 'ADMIN' || user?.isAdmin === true;

  useEffect(() => {
    if (isAdmin) navigate('/admin', { replace: true });
  }, [isAdmin, navigate]);

  if (isAdmin) return <Navigate to="/admin" replace />;

  const submit = async (event) => {
    event.preventDefault();
    setError('');
    setIsSubmitting(true);

    try {
      const data = await authApi.login({ email: email.trim(), password });
      const authenticatedUser = data.user || {};
      if (String(authenticatedUser.role || '').toUpperCase() !== 'ADMIN') {
        await authApi.logout();
        setError('This account does not have administrator access.');
        return;
      }

      if (typeof onAuthSuccess === 'function') {
        onAuthSuccess(authenticatedUser, data.accessToken);
      }
      navigate('/admin', { replace: true });
    } catch (authError) {
      setError(authError.message || 'Administrator sign-in failed.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <main className="tr-admin-login-page">
      <section className="tr-admin-login-card" aria-labelledby="admin-login-title">
        <span className="tr-eyebrow">TypeRace Control Room</span>
        <h1 id="admin-login-title">Administrator sign in</h1>
        <p className="tr-muted-text">Use an account provisioned with the ADMIN role.</p>

        {error && <div className="tr-alert tr-alert--error" role="alert">{error}</div>}

        <form className="tr-admin-login-form" onSubmit={submit}>
          <label className="tr-field">
            <span>Email</span>
            <input
              type="email"
              autoComplete="username"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </label>
          <label className="tr-field">
            <span>Password</span>
            <input
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </label>
          <button className="tr-btn tr-btn-primary tr-btn-lg" type="submit" disabled={isSubmitting}>
            {isSubmitting ? 'Signing in…' : 'Sign in to admin'}
          </button>
        </form>

        <Link className="tr-admin-login-back" to="/">Return to TypeRace</Link>
      </section>
    </main>
  );
}

export default AdminLoginPage;
