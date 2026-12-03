/**
 * Admin Dashboard & Flag Review API client for Member 4 frontend views.
 *
 * Supports plugging into an existing shared Axios/fetch apiClient via
 * createAdminApi({ apiClient }), or falls back to standard fetch with
 * configurable baseUrl and getToken().
 */

const DEFAULT_BASE_URL = '/api/admin';

function buildQueryString(params = {}) {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && String(value).trim() !== '') {
      search.set(key, String(value));
    }
  });
  const encoded = search.toString();
  return encoded ? `?${encoded}` : '';
}

function unwrapPayload(raw) {
  // Handle Axios response wrapper ({ data: { success, data } }) or direct JSON ({ success, data })
  const body = raw && raw.data !== undefined && raw.status !== undefined ? raw.data : raw;
  if (body && body.success === false) {
    const message = (body.error && body.error.message) || 'Request failed';
    const err = new Error(message);
    err.code = body.error && body.error.code;
    err.details = body.error && body.error.details;
    throw err;
  }
  if (body && body.success === true && body.data !== undefined) {
    return body.data;
  }
  return body;
}

export function createAdminApi(options = {}) {
  const { apiClient = null, baseUrl = DEFAULT_BASE_URL, getToken = null } = options;

  async function request(method, path, body = undefined) {
    const normalizedPath = path.startsWith('/') ? path : `/${path}`;

    if (apiClient) {
      const targetPath = `${baseUrl}${normalizedPath}`;
      const lowerMethod = method.toLowerCase();
      if (typeof apiClient[lowerMethod] === 'function') {
        const res =
          lowerMethod === 'get' || lowerMethod === 'delete'
            ? await apiClient[lowerMethod](targetPath)
            : await apiClient[lowerMethod](targetPath, body);
        return unwrapPayload(res);
      }
      if (typeof apiClient.request === 'function') {
        const res = await apiClient.request({ method, url: targetPath, data: body });
        return unwrapPayload(res);
      }
    }

    const headers = { 'Content-Type': 'application/json' };
    const token =
      typeof getToken === 'function'
        ? getToken()
        : typeof window !== 'undefined' && window.localStorage
          ? window.localStorage.getItem('token')
          : null;

    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const response = await fetch(`${baseUrl}${normalizedPath}`, {
      method,
      headers,
      credentials: 'include',
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    const json = await response.json().catch(() => null);
    if (!response.ok) {
      const message =
        (json && json.error && json.error.message) ||
        (json && json.message) ||
        `Request failed with status ${response.status}`;
      const err = new Error(message);
      err.status = response.status;
      err.code = json && json.error && json.error.code;
      throw err;
    }

    return unwrapPayload(json);
  }

  return {
    listUsers({ search = '', role = '', status = '', page = 1, limit = 20 } = {}) {
      const qs = buildQueryString({ search, role, status, page, limit });
      return request('GET', `/users${qs}`);
    },

    updateUserStatus(userId, { status, reason } = {}) {
      return request('PATCH', `/users/${encodeURIComponent(userId)}/status`, { status, reason });
    },

    unbanUser(userId) {
      return request('PATCH', `/users/${encodeURIComponent(userId)}/unban`, {});
    },

    getDashboardOverview({ activeWindowDays = 7, activityLimit = 10 } = {}) {
      const qs = buildQueryString({ activeWindowDays, activityLimit });
      return request('GET', `/dashboard${qs}`);
    },

    listRooms({ search = '', status = '', page = 1, limit = 20 } = {}) {
      const qs = buildQueryString({ search, status, page, limit });
      return request('GET', `/rooms${qs}`);
    },

    listCompletedRaces({ search = '', page = 1, limit = 20 } = {}) {
      const qs = buildQueryString({ search, page, limit });
      return request('GET', `/races${qs}`);
    },

    listAuditLogs({ action = '', targetId = '', page = 1, limit = 25 } = {}) {
      const qs = buildQueryString({ action, targetId, page, limit });
      return request('GET', `/audit-logs${qs}`);
    },

    listFlags({ status = '', severity = '', reason = '', page = 1, limit = 20 } = {}) {
      const qs = buildQueryString({ status, severity, reason, page, limit });
      return request('GET', `/flags${qs}`);
    },

    getFlagById(flagId) {
      return request('GET', `/flags/${encodeURIComponent(flagId)}`);
    },

    reviewFlag(flagId, { action, status, resolutionNote } = {}) {
      return request('PATCH', `/flags/${encodeURIComponent(flagId)}/review`, {
        action,
        status,
        resolutionNote,
      });
    },

    resolveFlag(flagId, resolutionNote = '') {
      return request('PATCH', `/flags/${encodeURIComponent(flagId)}/resolve`, {
        resolutionNote,
      });
    },

    dismissFlag(flagId, resolutionNote = '') {
      return request('PATCH', `/flags/${encodeURIComponent(flagId)}/dismiss`, {
        resolutionNote,
      });
    },
  };
}

export const defaultAdminApi = createAdminApi();
export default defaultAdminApi;
