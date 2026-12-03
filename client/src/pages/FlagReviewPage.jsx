import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createAdminApi } from '../services/adminApi';
import { AdminGuard } from '../components/admin/AdminGuard';
import { FlagList } from '../components/admin/FlagList';
import { FlagDetailModal } from '../components/admin/FlagDetailModal';
import '../styles/admin.css';

export function FlagReviewPage({
  user = null,
  isAuthLoading = false,
  apiClient = null,
  adminApi: injectedApi = null,
  skipGuard = false,
  onNavigateDashboard = null,
  onNavigateHome = null,
}) {
  const adminApi = useMemo(
    () => injectedApi || createAdminApi({ apiClient }),
    [injectedApi, apiClient]
  );

  const [filters, setFilters] = useState({ status: 'pending', severity: '' });
  const [page, setPage] = useState(1);
  const [flags, setFlags] = useState([]);
  const [pagination, setPagination] = useState({
    page: 1,
    limit: 20,
    total: 0,
    totalPages: 0,
    hasNextPage: false,
    hasPrevPage: false,
  });
  const [isLoadingList, setIsLoadingList] = useState(true);
  const [listError, setListError] = useState(null);

  const [selectedFlag, setSelectedFlag] = useState(null);
  const [isLoadingDetail, setIsLoadingDetail] = useState(false);
  const [isSubmittingReview, setIsSubmittingReview] = useState(false);
  const [detailError, setDetailError] = useState(null);

  const fetchFlags = useCallback(async () => {
    setIsLoadingList(true);
    setListError(null);
    try {
      const data = await adminApi.listFlags({
        status: filters.status,
        severity: filters.severity,
        page,
        limit: 20,
      });
      setFlags(data.flags || []);
      if (data.pagination) {
        setPagination(data.pagination);
      }
    } catch (err) {
      setListError(err.message || 'Failed to load flagged records');
    } finally {
      setIsLoadingList(false);
    }
  }, [adminApi, filters.status, filters.severity, page]);

  useEffect(() => {
    if (skipGuard || (user && (user.role === 'admin' || user.isAdmin === true))) {
      fetchFlags();
    }
  }, [fetchFlags, skipGuard, user]);

  const handleSelectFlag = useCallback(
    async (flag) => {
      setDetailError(null);
      setSelectedFlag(flag);
      setIsLoadingDetail(true);
      try {
        const data = await adminApi.getFlagById(flag.flagId);
        if (data && data.flag) {
          setSelectedFlag(data.flag);
        }
      } catch (err) {
        setDetailError(err.message || 'Failed to load flag details');
      } finally {
        setIsLoadingDetail(false);
      }
    },
    [adminApi]
  );

  const handleDecision = useCallback(
    async (decisionAction, flagId, resolutionNote) => {
      setIsSubmittingReview(true);
      setDetailError(null);
      try {
        const data =
          decisionAction === 'resolve'
            ? await adminApi.resolveFlag(flagId, resolutionNote)
            : await adminApi.dismissFlag(flagId, resolutionNote);

        if (data && data.flag) {
          setSelectedFlag(data.flag);
        }
        await fetchFlags();
      } catch (err) {
        setDetailError(err.message || 'Failed to submit flag review');
      } finally {
        setIsSubmittingReview(false);
      }
    },
    [adminApi, fetchFlags]
  );

  const handleFilterChange = (nextFilters) => {
    setFilters(nextFilters);
    setPage(1);
    setSelectedFlag(null);
  };

  const content = (
    <main className="tr-admin-page">
      <header className="tr-admin-header">
        <div>
          <h1>Flag Review</h1>
          <p className="tr-section-subtitle">
            Inspect anti-cheat flags and user reports, then resolve or dismiss each case.
          </p>
        </div>

        <div className="tr-admin-header__actions">
          {onNavigateDashboard && (
            <button
              type="button"
              className="tr-btn tr-btn-secondary"
              onClick={onNavigateDashboard}
            >
              Back to Dashboard
            </button>
          )}
          <button
            type="button"
            className="tr-btn tr-btn-secondary"
            onClick={fetchFlags}
            disabled={isLoadingList}
          >
            {isLoadingList ? 'Refreshing...' : 'Refresh'}
          </button>
        </div>
      </header>

      <div className="tr-flag-review-layout">
        <FlagList
          flags={flags}
          pagination={pagination}
          filters={filters}
          selectedFlagId={selectedFlag && selectedFlag.flagId}
          isLoading={isLoadingList}
          error={listError}
          onFilterChange={handleFilterChange}
          onPageChange={setPage}
          onSelectFlag={handleSelectFlag}
          onRetry={fetchFlags}
        />

        <FlagDetailModal
          flag={selectedFlag}
          isLoading={isLoadingDetail}
          isSubmitting={isSubmittingReview}
          error={detailError}
          onResolve={(id, note) => handleDecision('resolve', id, note)}
          onDismiss={(id, note) => handleDecision('dismiss', id, note)}
          onClose={selectedFlag ? () => setSelectedFlag(null) : null}
        />
      </div>
    </main>
  );

  if (skipGuard) {
    return content;
  }

  return (
    <AdminGuard
      user={user}
      isLoading={isAuthLoading}
      onNavigateHome={onNavigateHome}
    >
      {content}
    </AdminGuard>
  );
}

export default FlagReviewPage;
