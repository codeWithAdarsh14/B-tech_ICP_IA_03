import React from 'react';

function formatTimestamp(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString();
}

export function FlagList({
  flags = [],
  pagination = { page: 1, totalPages: 0, total: 0, hasNextPage: false, hasPrevPage: false },
  filters = { status: '', severity: '' },
  selectedFlagId = null,
  isLoading = false,
  error = null,
  onFilterChange,
  onPageChange,
  onSelectFlag,
  onRetry,
}) {
  return (
    <section className="tr-admin-card tr-flag-list" aria-label="Flagged content list">
      <div className="tr-flag-list__toolbar">
        <div>
          <h2 className="tr-section-title">Flagged Content Queue</h2>
          <p className="tr-section-subtitle">
            {pagination.total} {pagination.total === 1 ? 'record' : 'records'} matching filters
          </p>
        </div>

        <div className="tr-flag-list__filters">
          <label className="tr-filter-field">
            <span>Status</span>
            <select
              aria-label="Filter flags by status"
              value={filters.status || ''}
              onChange={(e) => onFilterChange && onFilterChange({ ...filters, status: e.target.value })}
            >
              <option value="">All statuses</option>
              <option value="pending">Pending</option>
              <option value="resolved">Resolved</option>
              <option value="dismissed">Dismissed</option>
            </select>
          </label>

          <label className="tr-filter-field">
            <span>Severity</span>
            <select
              aria-label="Filter flags by severity"
              value={filters.severity || ''}
              onChange={(e) => onFilterChange && onFilterChange({ ...filters, severity: e.target.value })}
            >
              <option value="">All severities</option>
              <option value="critical">Critical</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>
          </label>
        </div>
      </div>

      {error && (
        <div className="tr-alert tr-alert--error" role="alert">
          <span>{error}</span>
          {onRetry && (
            <button type="button" className="tr-btn tr-btn-sm tr-btn-secondary" onClick={onRetry}>
              Retry
            </button>
          )}
        </div>
      )}

      {isLoading ? (
        <div className="tr-state-box" role="status" aria-live="polite">
          <div className="tr-admin-spinner" aria-hidden="true" />
          <p>Loading flagged records...</p>
        </div>
      ) : flags.length === 0 ? (
        <div className="tr-state-box">
          <p className="tr-empty-title">No flagged records found</p>
          <p className="tr-empty-desc">
            There are no flags matching the selected filters.
          </p>
        </div>
      ) : (
        <div className="tr-table-wrap">
          <table className="tr-table">
            <thead>
              <tr>
                <th>User</th>
                <th>Reason</th>
                <th>Severity</th>
                <th>Status</th>
                <th>Reported</th>
                <th className="tr-text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {flags.map((flag) => {
                const isSelected = selectedFlagId === flag.flagId;
                return (
                  <tr
                    key={flag.flagId}
                    className={isSelected ? 'tr-table-row--selected' : ''}
                    onClick={() => onSelectFlag && onSelectFlag(flag)}
                  >
                    <td>
                      <div className="tr-user-cell">
                        <strong>
                          {(flag.targetUser && flag.targetUser.username) || flag.userId || 'Unknown'}
                        </strong>
                        {flag.raceSummary && (
                          <span className="tr-muted-text">
                            {flag.raceSummary.wpm} WPM · {flag.raceSummary.accuracy}%
                          </span>
                        )}
                      </div>
                    </td>
                    <td>{flag.reason}</td>
                    <td>
                      <span className={`tr-badge tr-badge--severity-${flag.severity || 'medium'}`}>
                        {flag.severity || 'medium'}
                      </span>
                    </td>
                    <td>
                      <span className={`tr-badge tr-badge--status-${flag.status || 'pending'}`}>
                        {flag.status || 'pending'}
                      </span>
                    </td>
                    <td>{formatTimestamp(flag.createdAt)}</td>
                    <td className="tr-text-right">
                      <button
                        type="button"
                        className="tr-btn tr-btn-sm tr-btn-secondary"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectFlag && onSelectFlag(flag);
                        }}
                      >
                        {flag.status === 'pending' ? 'Review' : 'Details'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {pagination.totalPages > 1 && (
        <div className="tr-pagination">
          <button
            type="button"
            className="tr-btn tr-btn-sm tr-btn-secondary"
            disabled={!pagination.hasPrevPage || isLoading}
            onClick={() => onPageChange && onPageChange(pagination.page - 1)}
          >
            Previous
          </button>
          <span className="tr-pagination__info">
            Page {pagination.page} of {pagination.totalPages}
          </span>
          <button
            type="button"
            className="tr-btn tr-btn-sm tr-btn-secondary"
            disabled={!pagination.hasNextPage || isLoading}
            onClick={() => onPageChange && onPageChange(pagination.page + 1)}
          >
            Next
          </button>
        </div>
      )}
    </section>
  );
}

export default FlagList;
