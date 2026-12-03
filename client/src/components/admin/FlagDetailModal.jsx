import React, { useEffect, useState } from 'react';

function formatTimestamp(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString();
}

export function FlagDetailModal({
  flag = null,
  isLoading = false,
  isSubmitting = false,
  error = null,
  onResolve,
  onDismiss,
  onClose,
}) {
  const [resolutionNote, setResolutionNote] = useState('');

  useEffect(() => {
    setResolutionNote((flag && flag.resolutionNote) || '');
  }, [flag && flag.flagId]);

  if (isLoading) {
    return (
      <aside className="tr-admin-card tr-flag-detail" aria-label="Flag details">
        <div className="tr-state-box" role="status" aria-live="polite">
          <div className="tr-admin-spinner" aria-hidden="true" />
          <p>Loading flag details...</p>
        </div>
      </aside>
    );
  }

  if (!flag) {
    return (
      <aside className="tr-admin-card tr-flag-detail" aria-label="Flag details">
        <div className="tr-state-box">
          <p className="tr-empty-title">Select a flag to inspect</p>
          <p className="tr-empty-desc">
            Choose any flagged entry from the queue to inspect metrics and record a moderation decision.
          </p>
        </div>
      </aside>
    );
  }

  const isPending = flag.status === 'pending';

  return (
    <aside className="tr-admin-card tr-flag-detail" aria-label="Flag detail and review">
      <div className="tr-flag-detail__header">
        <div>
          <span className="tr-muted-text">Flag #{flag.flagId}</span>
          <h3 className="tr-section-title">{flag.reason}</h3>
        </div>
        <div className="tr-flag-detail__badges">
          <span className={`tr-badge tr-badge--severity-${flag.severity || 'medium'}`}>
            {flag.severity || 'medium'}
          </span>
          <span className={`tr-badge tr-badge--status-${flag.status || 'pending'}`}>
            {flag.status || 'pending'}
          </span>
          {onClose && (
            <button
              type="button"
              className="tr-btn tr-btn-sm tr-btn-ghost"
              onClick={onClose}
              aria-label="Close flag details"
            >
              Close
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="tr-alert tr-alert--error" role="alert">
          <span>{error}</span>
        </div>
      )}

      <dl className="tr-detail-grid">
        <div>
          <dt>Target User</dt>
          <dd>
            {(flag.targetUser && `${flag.targetUser.displayName} (@${flag.targetUser.username})`) ||
              flag.userId ||
              'Unknown'}
          </dd>
        </div>
        <div>
          <dt>Reported At</dt>
          <dd>{formatTimestamp(flag.createdAt)}</dd>
        </div>
        <div>
          <dt>Race ID</dt>
          <dd>{flag.raceId || '—'}</dd>
        </div>
        <div>
          <dt>Race Result ID</dt>
          <dd>{flag.raceResultId || '—'}</dd>
        </div>
      </dl>

      {flag.raceSummary && (
        <div className="tr-detail-section">
          <h4>Associated Race Performance</h4>
          <div className="tr-metrics-row">
            <span>WPM: <strong>{flag.raceSummary.wpm}</strong></span>
            <span>Raw WPM: <strong>{flag.raceSummary.rawWpm}</strong></span>
            <span>Accuracy: <strong>{flag.raceSummary.accuracy}%</strong></span>
          </div>
        </div>
      )}

      <div className="tr-detail-section">
        <h4>Details</h4>
        <p className="tr-detail-description">
          {flag.details || 'No additional description recorded.'}
        </p>
      </div>

      {flag.metrics && (
        <div className="tr-detail-section">
          <h4>Telemetry / Anti-Cheat Snapshot</h4>
          <pre className="tr-code-box">{JSON.stringify(flag.metrics, null, 2)}</pre>
        </div>
      )}

      {isPending ? (
        <form
          className="tr-review-form"
          onSubmit={(e) => {
            e.preventDefault();
          }}
        >
          <label className="tr-form-field">
            <span>Review Note (optional)</span>
            <textarea
              rows={3}
              maxLength={1000}
              placeholder="Document why this flag is resolved or dismissed..."
              value={resolutionNote}
              disabled={isSubmitting}
              onChange={(e) => setResolutionNote(e.target.value)}
            />
          </label>

          <p className="tr-muted-text">
            Reviewing updates flag status only; user accounts and race records are preserved.
          </p>

          <div className="tr-review-actions">
            <button
              type="button"
              className="tr-btn tr-btn-primary"
              disabled={isSubmitting}
              onClick={() => onResolve && onResolve(flag.flagId, resolutionNote)}
            >
              {isSubmitting ? 'Saving...' : 'Resolve Flag'}
            </button>
            <button
              type="button"
              className="tr-btn tr-btn-secondary"
              disabled={isSubmitting}
              onClick={() => onDismiss && onDismiss(flag.flagId, resolutionNote)}
            >
              {isSubmitting ? 'Saving...' : 'Dismiss Flag'}
            </button>
          </div>
        </form>
      ) : (
        <div className="tr-detail-section tr-review-summary">
          <h4>Review Audit</h4>
          <dl className="tr-detail-grid">
            <div>
              <dt>Reviewed By</dt>
              <dd>
                {(flag.reviewer && flag.reviewer.username) || flag.reviewedBy || 'Administrator'}
              </dd>
            </div>
            <div>
              <dt>Reviewed At</dt>
              <dd>{formatTimestamp(flag.reviewedAt)}</dd>
            </div>
          </dl>
          <p className="tr-detail-description">
            {flag.resolutionNote || 'No resolution note provided.'}
          </p>
        </div>
      )}
    </aside>
  );
}

export default FlagDetailModal;
