const path = require('path');
const dotenv = require('dotenv');
const { parseDurationToMs } = require('../utils/crypto.util');

// Load .env from server directory if present.
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const MIN_PRODUCTION_SECRET_LENGTH = 32;
const PLACEHOLDER_SECRET_PATTERNS = [
  /^change[-_]?me(?:[-_].*)?$/i,
  /^<[^>]+>$/,
  /^(?:replace[-_]?me|your[-_]?secret|placeholder|secret|default)$/i,
];

const DEV_ALLOWED_ORIGINS = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:5174',
  'http://127.0.0.1:5174',
];

function parsePositiveInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function parseNonNegativeInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function normalizeOrigin(origin) {
  return typeof origin === 'string' ? origin.trim().replace(/\/+$/, '') : '';
}

function resolveAllowedOrigins({
  nodeEnv = process.env.NODE_ENV || 'development',
  corsOrigins = process.env.CORS_ORIGINS,
  clientUrl = process.env.CLIENT_URL,
} = {}) {
  const configured = [corsOrigins, clientUrl]
    .filter(Boolean)
    .join(',')
    .split(',')
    .map(normalizeOrigin)
    .filter((origin) => origin && origin !== '*');

  if (nodeEnv === 'production') {
    return Array.from(new Set(configured));
  }

  return Array.from(new Set([...configured, ...DEV_ALLOWED_ORIGINS]));
}

function createCorsOriginValidator(allowedOriginsList) {
  const allowedSet = new Set(allowedOriginsList);
  return (origin, callback) => {
    if (!origin) return callback(null, true);
    if (allowedSet.has(normalizeOrigin(origin))) return callback(null, true);
    return callback(new Error('Origin not allowed by CORS'));
  };
}

function isPlaceholderSecret(value) {
  if (typeof value !== 'string') return true;
  const trimmed = value.trim();
  if (!trimmed) return true;
  return PLACEHOLDER_SECRET_PATTERNS.some((pattern) => pattern.test(trimmed));
}

function validateJwtSecret(value, envName, isProduction) {
  if (typeof value !== 'string' || !value.trim()) return null;

  if (isPlaceholderSecret(value)) {
    if (isProduction) {
      throw new Error(`Insecure placeholder value for required environment variable: ${envName}`);
    }
    return null;
  }

  if (isProduction && value.length < MIN_PRODUCTION_SECRET_LENGTH) {
    throw new Error(
      `${envName} must be at least ${MIN_PRODUCTION_SECRET_LENGTH} characters in production`
    );
  }

  return value;
}

function resolveSecret(sourceEnv, primaryEnvName, fallbackEnvName, devDefault, isProduction) {
  const primary = validateJwtSecret(sourceEnv[primaryEnvName], primaryEnvName, isProduction);
  if (primary) return primary;

  if (fallbackEnvName) {
    const fallback = validateJwtSecret(sourceEnv[fallbackEnvName], fallbackEnvName, isProduction);
    if (fallback) return fallback;
  }

  if (isProduction) {
    throw new Error(`Missing or insecure required environment variable: ${primaryEnvName}`);
  }
  return devDefault;
}

function resolveDuration(value, defaultValue, envName) {
  const raw = typeof value === 'string' && value.trim() ? value.trim() : defaultValue;
  const durationMs = parseDurationToMs(raw);
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    throw new Error(`Invalid positive duration for ${envName}: ${raw}`);
  }
  return raw;
}

function createEnv(sourceEnv = process.env) {
  const nodeEnv = sourceEnv.NODE_ENV || 'development';
  const isProduction = nodeEnv === 'production';
  const isTest = nodeEnv === 'test';

  const accessSecret = resolveSecret(
    sourceEnv,
    'JWT_ACCESS_SECRET',
    'JWT_SECRET',
    'dev-only-typerace-access-secret-change-in-production',
    isProduction
  );
  const refreshSecret = resolveSecret(
    sourceEnv,
    'JWT_REFRESH_SECRET',
    null,
    'dev-only-typerace-refresh-secret-change-in-production',
    isProduction
  );

  if (isProduction && accessSecret === refreshSecret) {
    throw new Error('JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be distinct in production');
  }

  const clientUrl =
    sourceEnv.CLIENT_URL || (nodeEnv === 'production' ? '' : 'http://localhost:5173');

  return {
    nodeEnv,
    isProduction,
    isTest,
    port: parsePositiveInt(sourceEnv.PORT, 5001),
    // MONGODB_URI is documented; retain MONGO_URI for existing deployments.
    mongoUri: sourceEnv.MONGODB_URI || sourceEnv.MONGO_URI || '',
    mongoDnsServers: (sourceEnv.MONGODB_DNS_SERVERS || '')
      .split(',')
      .map((server) => server.trim())
      .filter(Boolean),
    mongoServerSelectionTimeoutMs: parsePositiveInt(
      sourceEnv.MONGODB_SERVER_SELECTION_TIMEOUT_MS,
      10000
    ),
    mongoConnectRetries: parseNonNegativeInt(sourceEnv.MONGODB_CONNECT_RETRIES, 2),
    clientUrl,
    allowedOrigins: resolveAllowedOrigins({
      nodeEnv,
      corsOrigins: sourceEnv.CORS_ORIGINS,
      clientUrl,
    }),

    jwt: {
      accessSecret,
      refreshSecret,
      accessExpiresIn: resolveDuration(
        sourceEnv.JWT_ACCESS_EXPIRES_IN,
        '15m',
        'JWT_ACCESS_EXPIRES_IN'
      ),
      refreshExpiresIn: resolveDuration(
        sourceEnv.JWT_REFRESH_EXPIRES_IN,
        '7d',
        'JWT_REFRESH_EXPIRES_IN'
      ),
      guestExpiresIn: resolveDuration(
        sourceEnv.GUEST_SESSION_EXPIRES_IN,
        '24h',
        'GUEST_SESSION_EXPIRES_IN'
      ),
      issuer: (sourceEnv.JWT_ISSUER || '').trim() || 'typerace-auth',
      audience: (sourceEnv.JWT_AUDIENCE || '').trim() || 'typerace-api',
    },

    security: {
      bcryptSaltRounds: parsePositiveInt(sourceEnv.BCRYPT_SALT_ROUNDS, isTest ? 4 : 12),
      passwordResetExpiresMinutes: parsePositiveInt(
        sourceEnv.PASSWORD_RESET_EXPIRES_MINUTES,
        15
      ),
      refreshCookieName: sourceEnv.REFRESH_COOKIE_NAME || 'typerace_refresh_token',
      csrfCookieName: sourceEnv.CSRF_COOKIE_NAME || 'typerace_csrf_token',
      cookieSecure:
        sourceEnv.COOKIE_SECURE !== undefined
          ? sourceEnv.COOKIE_SECURE === 'true'
          : isProduction,
      cookieSameSite: sourceEnv.COOKIE_SAME_SITE || (isProduction ? 'none' : 'lax'),
      exposeResetTokenInDev: sourceEnv.EXPOSE_RESET_TOKEN_IN_DEV === 'true',
    },

    rateLimit: {
      windowMs: parsePositiveInt(sourceEnv.RATE_LIMIT_WINDOW_MS, 15 * 60 * 1000),
      authMax: parsePositiveInt(sourceEnv.RATE_LIMIT_AUTH_MAX, 20),
      passwordResetMax: parsePositiveInt(sourceEnv.RATE_LIMIT_PASSWORD_RESET_MAX, 5),
      guestMax: parsePositiveInt(sourceEnv.RATE_LIMIT_GUEST_MAX, 30),
    },
  };
}

const env = createEnv(process.env);
Object.defineProperties(env, {
  createEnv: { value: createEnv, enumerable: false },
  isPlaceholderSecret: { value: isPlaceholderSecret, enumerable: false },
});

env.DEV_ALLOWED_ORIGINS = DEV_ALLOWED_ORIGINS;
env.resolveAllowedOrigins = resolveAllowedOrigins;
env.createCorsOriginValidator = createCorsOriginValidator;
env.corsOriginValidator = createCorsOriginValidator(env.allowedOrigins);

module.exports = env;
