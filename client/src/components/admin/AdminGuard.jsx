import React from 'react';

/**
 * Route/view guard for admin-only UI pages.
 * Note: Backend endpoints enforce authoritative JWT + role authorization;
 * this guard solely manages client-side navigation/UI visibility.
 */
export function AdminGuard({
  user = null,
  isLoading = false,
  onNavigateHome = null,
  fallback = null,
  children,
}) {
  if (isLoading) {
    return (
      <div className="tr-admin-guard-state" role="status" aria-live="polite">
        <div className="tr-admin-spinner" aria-hidden="true" />
        <p>Verifying administrator session...</p>
      </div>
    );
  }

  if (!user) {
    if (fallback) return fallback;
    return (
      <section className="tr-admin-guard-state tr-admin-card" aria-label="Authentication required">
        <h2>Sign In Required</h2>
        <p>Please sign in with an administrator account to access this section.</p>
        {onNavigateHome && (
          <button type="button" className="tr-btn tr-btn-secondary" onClick={onNavigateHome}>
            Return to Home
          </button>
        )}
      </section>
    );
  }

  const isAdmin =
    String(user.role || '').toUpperCase() === 'ADMIN' || user.isAdmin === true;
  if (!isAdmin) {
    if (fallback) return fallback;
    return (
      <section className="tr-admin-guard-state tr-admin-card" aria-label="Access denied">
        <h2>Administrator Access Required</h2>
        <p>Your account does not have permission to view admin moderation tools.</p>
        {onNavigateHome && (
          <button type="button" className="tr-btn tr-btn-secondary" onClick={onNavigateHome}>
            Return to Lobby
          </button>
        )}
      </section>
    );
  }

  return <>{children}</>;
}

export default AdminGuard;
