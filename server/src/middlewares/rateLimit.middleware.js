const rateLimit = require('express-rate-limit');
const env = require('../config/env');

function buildLimiter({ windowMs, max, message, code }) {
  return rateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, res) => {
      res.status(429).json({
        success: false,
        error: {
          code: code || 'RATE_LIMIT_EXCEEDED',
          message,
        },
      });
    },
  });
}

/**
 * Creates fresh rate limiter instances (useful both at app startup and in isolated tests).
 */
function createAuthRateLimiters(overrides = {}) {
  const windowMs = overrides.windowMs || env.rateLimit.windowMs;

  return {
    loginLimiter: buildLimiter({
      windowMs,
      max: overrides.loginMax || env.rateLimit.authMax,
      code: 'LOGIN_RATE_LIMIT_EXCEEDED',
      message: 'Too many login attempts. Please try again later.',
    }),
    registerLimiter: buildLimiter({
      windowMs,
      max: overrides.registerMax || env.rateLimit.authMax,
      code: 'REGISTER_RATE_LIMIT_EXCEEDED',
      message: 'Too many registration attempts. Please try again later.',
    }),
    passwordResetLimiter: buildLimiter({
      windowMs,
      max: overrides.passwordResetMax || env.rateLimit.passwordResetMax,
      code: 'PASSWORD_RESET_RATE_LIMIT_EXCEEDED',
      message: 'Too many password reset requests. Please try again later.',
    }),
    refreshLimiter: buildLimiter({
      windowMs,
      max: overrides.refreshMax || env.rateLimit.authMax * 2,
      code: 'REFRESH_RATE_LIMIT_EXCEEDED',
      message: 'Too many token refresh requests. Please try again later.',
    }),
    guestLimiter: buildLimiter({
      windowMs,
      max: overrides.guestMax || env.rateLimit.guestMax,
      code: 'GUEST_RATE_LIMIT_EXCEEDED',
      message: 'Too many guest session requests. Please try again later.',
    }),
  };
}

module.exports = {
  createAuthRateLimiters,
};
