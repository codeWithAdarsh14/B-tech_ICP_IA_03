const crypto = require('crypto');

const DURATION_UNITS_MS = Object.freeze({
  ms: 1,
  s: 1000,
  m: 60 * 1000,
  h: 60 * 60 * 1000,
  d: 24 * 60 * 60 * 1000,
});

/**
 * Computes a SHA-256 hex digest of a raw token so raw tokens are never stored in DB.
 * @param {string} rawToken
 * @returns {string}
 */
function hashToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
}

/**
 * Generates a cryptographically strong random hex token.
 * @param {number} [numBytes=32]
 * @returns {string}
 */
function generateRandomToken(numBytes = 32) {
  return crypto.randomBytes(numBytes).toString('hex');
}

/**
 * Generates a random UUID v4.
 * @returns {string}
 */
function generateUUID() {
  return crypto.randomUUID();
}

/**
 * Constant-time string comparison to mitigate timing attacks (e.g., CSRF tokens).
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
function constantTimeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') {
    return false;
  }
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Parses a duration string (e.g. "15m", "7d", "24h", "30s") or numeric seconds into milliseconds.
 * @param {string|number} duration
 * @returns {number}
 */
function parseDurationToMs(duration) {
  if (typeof duration === 'number' && Number.isFinite(duration) && duration > 0) {
    return duration * 1000;
  }

  if (typeof duration !== 'string') {
    throw new Error(`Invalid duration format: ${String(duration)}`);
  }

  const trimmed = duration.trim().toLowerCase();
  const match = /^(\d+)\s*(ms|s|m|h|d)?$/.exec(trimmed);
  if (!match) {
    throw new Error(`Unsupported duration string: ${duration}`);
  }

  const value = Number.parseInt(match[1], 10);
  const unit = match[2] || 's';
  return value * DURATION_UNITS_MS[unit];
}

module.exports = {
  hashToken,
  generateRandomToken,
  generateUUID,
  constantTimeEqual,
  parseDurationToMs,
};
