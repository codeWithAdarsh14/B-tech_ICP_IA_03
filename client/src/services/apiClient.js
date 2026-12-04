const TOKEN_STORAGE_KEY = 'token';
const REFRESH_TOKEN_STORAGE_KEY = 'typerace_refresh_token';
const USER_STORAGE_KEY = 'typerace_user';
const CSRF_COOKIE_NAME = 'typerace_csrf_token';

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');

export function getStoredToken() {
  if (typeof window === 'undefined' || !window.localStorage) {
    return null;
  }
  return window.localStorage.getItem(TOKEN_STORAGE_KEY);
}

export function getStoredRefreshToken() {
  if (typeof window === 'undefined' || !window.localStorage) {
    return null;
  }
  return window.localStorage.getItem(REFRESH_TOKEN_STORAGE_KEY);
}

export function getStoredUser() {
  if (typeof window === 'undefined' || !window.localStorage) {
    return null;
  }
  const raw = window.localStorage.getItem(USER_STORAGE_KEY);
  if (!raw) {
    return null;
  }
  try {
    return JSON.parse(raw);
  } catch (_err) {
    return null;
  }
}

export function setAuthSession({ user, accessToken, refreshToken } = {}) {
  if (typeof window === 'undefined' || !window.localStorage) {
    return;
  }
  if (accessToken) {
    window.localStorage.setItem(TOKEN_STORAGE_KEY, accessToken);
  }
  if (refreshToken) {
    window.localStorage.setItem(REFRESH_TOKEN_STORAGE_KEY, refreshToken);
  }
  if (user !== undefined) {
    if (user === null) {
      window.localStorage.removeItem(USER_STORAGE_KEY);
    } else {
      window.localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(user));
    }
  }
}

export function clearAuthSession() {
  if (typeof window === 'undefined' || !window.localStorage) {
    return;
  }
  window.localStorage.removeItem(TOKEN_STORAGE_KEY);
  window.localStorage.removeItem(REFRESH_TOKEN_STORAGE_KEY);
  window.localStorage.removeItem(USER_STORAGE_KEY);
}

function getCookieValue(name) {
  if (typeof document === 'undefined' || !document.cookie) {
    return null;
  }
  const prefix = `${encodeURIComponent(name)}=`;
  const parts = document.cookie.split(';');
  for (const part of parts) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) {
      return decodeURIComponent(trimmed.slice(prefix.length));
    }
  }
  return null;
}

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

function createApiError(message, status, code, details) {
  const error = new Error(message || 'Request failed');
  error.status = status;
  if (code) error.code = code;
  if (details !== undefined) error.details = details;
  return error;
}

async function rawFetch(method, url, body = undefined, { headers: extraHeaders = {} } = {}) {
  const fullUrl = url.startsWith('http') ? url : `${API_BASE_URL}${url}`;
  const headers = {
    'Content-Type': 'application/json',
    ...extraHeaders,
  };

  const token = getStoredToken();
  if (token && !headers.Authorization) {
    headers.Authorization = `Bearer ${token}`;
  }

  const csrfToken = getCookieValue(CSRF_COOKIE_NAME);
  if (csrfToken && !headers['X-CSRF-Token']) {
    headers['X-CSRF-Token'] = csrfToken;
  }

  const response = await fetch(fullUrl, {
    method,
    headers,
    credentials: 'include',
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const json = await response.json().catch(() => null);

  if (!response.ok || (json && json.success === false)) {
    const message =
      (json && json.error && json.error.message) ||
      (json && json.message) ||
      `Request failed with status ${response.status}`;
    const code = json && json.error && json.error.code;
    const details = json && json.error && json.error.details;
    throw createApiError(message, response.status, code, details);
  }

  return {
    status: response.status,
    data: json,
  };
}

function unwrapData(payload) {
  if (payload && payload.success === true && payload.data !== undefined) {
    return payload.data;
  }
  return payload;
}

let refreshPromise = null;

export async function refreshAccessToken() {
  if (refreshPromise) {
    return refreshPromise;
  }

  refreshPromise = (async () => {
    const storedRefresh = getStoredRefreshToken();
    const res = await rawFetch('POST', '/api/v1/auth/refresh', storedRefresh ? { refreshToken: storedRefresh } : {});
    const data = unwrapData(res.data);
    if (data && data.accessToken) {
      setAuthSession({
        user: data.user || getStoredUser(),
        accessToken: data.accessToken,
        refreshToken: data.refreshToken,
      });
    }
    return data;
  })().finally(() => {
    refreshPromise = null;
  });

  return refreshPromise;
}

async function requestWithRetry(method, url, body = undefined, options = {}) {
  try {
    return await rawFetch(method, url, body, options);
  } catch (err) {
    const isAuthRefreshUrl = url.includes('/auth/refresh') || url.includes('/auth/login') || url.includes('/auth/register');
    if (err.status === 401 && !isAuthRefreshUrl && !options.skipRefresh) {
      const hasRefresh = Boolean(getStoredRefreshToken() || getCookieValue(CSRF_COOKIE_NAME));
      if (hasRefresh) {
        try {
          await refreshAccessToken();
          return await rawFetch(method, url, body, options);
        } catch (_refreshErr) {
          clearAuthSession();
          throw err;
        }
      }
    }
    throw err;
  }
}

/**
 * Shared Axios-compatible HTTP client (works with Member 4's createAdminApi({ apiClient })).
 */
export const apiClient = {
  get(url, options) {
    return requestWithRetry('GET', url, undefined, options);
  },
  post(url, body, options) {
    return requestWithRetry('POST', url, body, options);
  },
  patch(url, body, options) {
    return requestWithRetry('PATCH', url, body, options);
  },
  put(url, body, options) {
    return requestWithRetry('PUT', url, body, options);
  },
  delete(url, options) {
    return requestWithRetry('DELETE', url, undefined, options);
  },
  request({ method = 'GET', url, data, headers } = {}) {
    return requestWithRetry(method.toUpperCase(), url, data, { headers });
  },
};

export const authApi = {
  async register({ username, email, password, displayName, guestToken } = {}) {
    const res = await apiClient.post(
      '/api/v1/auth/register',
      { username, email, password, ...(displayName ? { displayName } : {}), ...(guestToken ? { guestToken } : {}) },
      { skipRefresh: true }
    );
    const data = unwrapData(res.data);
    setAuthSession({
      user: data.user,
      accessToken: data.accessToken,
      refreshToken: data.refreshToken,
    });
    return data;
  },

  async login({ identifier, email, username, password } = {}) {
    const res = await apiClient.post(
      '/api/v1/auth/login',
      { ...(identifier ? { identifier } : {}), ...(email ? { email } : {}), ...(username ? { username } : {}), password },
      { skipRefresh: true }
    );
    const data = unwrapData(res.data);
    setAuthSession({
      user: data.user,
      accessToken: data.accessToken,
      refreshToken: data.refreshToken,
    });
    return data;
  },

  async createGuest(username) {
    const res = await apiClient.post(
      '/api/v1/auth/guest',
      username ? { username } : {},
      { skipRefresh: true }
    );
    const data = unwrapData(res.data);
    setAuthSession({
      user: data.user,
      accessToken: data.accessToken,
    });
    return data;
  },

  async upgradeGuest({ username, email, password }) {
    const res = await apiClient.post('/api/v1/auth/guest/upgrade', {
      username,
      email,
      password,
    });
    const data = unwrapData(res.data);
    setAuthSession({
      user: data.user,
      accessToken: data.accessToken,
      refreshToken: data.refreshToken,
    });
    return data;
  },

  async getMe() {
    const res = await apiClient.get('/api/v1/auth/me');
    const data = unwrapData(res.data);
    if (data && data.user) {
      setAuthSession({ user: data.user });
      return data.user;
    }
    return data;
  },

  async logout({ allSessions = false } = {}) {
    const refreshToken = getStoredRefreshToken();
    try {
      await apiClient.post(
        '/api/v1/auth/logout',
        { allSessions, ...(refreshToken ? { refreshToken } : {}) },
        { skipRefresh: true }
      );
    } finally {
      clearAuthSession();
    }
  },
};

export const leaderboardApi = {
  async getDaily({ date, page = 1, limit = 20, userId, search } = {}) {
    const qs = buildQueryString({ date, page, limit, userId, search });
    const res = await apiClient.get(`/api/leaderboards/daily${qs}`);
    return unwrapData(res.data);
  },

  async getAllTime({ page = 1, limit = 20, userId, search } = {}) {
    const qs = buildQueryString({ page, limit, userId, search });
    const res = await apiClient.get(`/api/leaderboards/all-time${qs}`);
    return unwrapData(res.data);
  },

  async getUserRank({ scope = 'all-time', userId } = {}) {
    const res = await apiClient.get(`/api/leaderboards/${encodeURIComponent(scope)}/rank/${encodeURIComponent(userId)}`);
    return unwrapData(res.data);
  },
};

export const statsApi = {
  async getMyStats() {
    const res = await apiClient.get('/api/stats/me');
    return unwrapData(res.data);
  },

  async getMyHeatmap({ days = 180, startDate, endDate, timezone } = {}) {
    const qs = buildQueryString({ days, startDate, endDate, timezone });
    const res = await apiClient.get(`/api/stats/me/heatmap${qs}`);
    return unwrapData(res.data);
  },

  async getMyRaceHistory({ page = 1, limit = 20 } = {}) {
    const qs = buildQueryString({ page, limit });
    const res = await apiClient.get(`/api/stats/me/history${qs}`);
    return unwrapData(res.data);
  },

  async getMyRaceReport(raceId) {
    const res = await apiClient.get(`/api/stats/me/races/${encodeURIComponent(raceId)}`);
    return unwrapData(res.data);
  },

  async getMyAchievements() {
    const res = await apiClient.get('/api/stats/me/achievements');
    return unwrapData(res.data);
  },

  async getProfileStats(userId) {
    const res = await apiClient.get(`/api/stats/profile/${encodeURIComponent(userId)}`);
    return unwrapData(res.data);
  },

  async getProfileHeatmap(userId, { days = 180, startDate, endDate, timezone } = {}) {
    const qs = buildQueryString({ days, startDate, endDate, timezone });
    const res = await apiClient.get(`/api/stats/profile/${encodeURIComponent(userId)}/heatmap${qs}`);
    return unwrapData(res.data);
  },
};

export default apiClient;
