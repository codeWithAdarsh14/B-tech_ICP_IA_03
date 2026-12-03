const env = require('../config/env');
const { generateRandomToken, constantTimeEqual } = require('../utils/crypto.util');
const { ForbiddenError } = require('../utils/errors');

/**
 * Issues a readable CSRF token cookie for browser clients using HTTP-only refresh cookies.
 */
function issueCsrfTokenCookie(res) {
  const csrfToken = generateRandomToken(24);
  res.cookie(env.security.csrfCookieName, csrfToken, {
    httpOnly: false,
    secure: env.security.cookieSecure,
    sameSite: env.security.cookieSameSite,
    path: '/',
  });
  return csrfToken;
}

/**
 * Clears the CSRF cookie on logout.
 */
function clearCsrfTokenCookie(res) {
  res.clearCookie(env.security.csrfCookieName, {
    httpOnly: false,
    secure: env.security.cookieSecure,
    sameSite: env.security.cookieSameSite,
    path: '/',
  });
}

/**
 * Enforces double-submit cookie CSRF protection whenever cookie-based refresh auth is used.
 * Non-browser clients passing `refreshToken` directly in JSON body without relying on cookies
 * bypass cookie-CSRF checks cleanly.
 */
function verifyCsrfForCookieAuth(req, _res, next) {
  const hasRefreshCookie = Boolean(req.cookies?.[env.security.refreshCookieName]);
  const hasExplicitBodyToken = Boolean(req.body?.refreshToken);

  if (!hasRefreshCookie || hasExplicitBodyToken) {
    return next();
  }

  const origin = req.headers.origin;
  if (origin && env.allowedOrigins.length > 0 && !env.allowedOrigins.includes(origin)) {
    return next(new ForbiddenError('Cross-origin request blocked', 'CSRF_ORIGIN_MISMATCH'));
  }

  const cookieToken = req.cookies?.[env.security.csrfCookieName];
  const headerToken = req.headers['x-csrf-token'];

  if (!cookieToken || !headerToken || !constantTimeEqual(String(cookieToken), String(headerToken))) {
    return next(new ForbiddenError('Invalid or missing CSRF token', 'CSRF_VALIDATION_FAILED'));
  }

  return next();
}

module.exports = {
  issueCsrfTokenCookie,
  clearCsrfTokenCookie,
  verifyCsrfForCookieAuth,
};
