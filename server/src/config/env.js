const path = require('path');
const dotenv = require('dotenv');

// Load .env from server directory if present
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const NODE_ENV = process.env.NODE_ENV || 'development';
const isProduction = NODE_ENV === 'production';
const isTest = NODE_ENV === 'test';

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
  nodeEnv = NODE_ENV,
  corsOrigins = process.env.CORS_ORIGINS,
  clientUrl = process.env.CLIENT_URL,
} = {}) {
  const prod = nodeEnv === 'production';
  const raw = corsOrigins || clientUrl || '';
  const configured = raw
    .split(',')
    .map(normalizeOrigin)
    .filter((origin) => Boolean(origin) && origin !== '*');

  if (prod) {
    return configured.length > 0 ? Array.from(new Set(configured)) : ['http://localhost:5173'];
  }

  return Array.from(new Set([...configured, ...DEV_ALLOWED_ORIGINS]));
}

function createCorsOriginValidator(allowedOriginsList) {
  const allowedSet = new Set(allowedOriginsList);
  return (origin, callback) => {
    if (!origin) {
      return callback(null, true);
    }
    const normalized = normalizeOrigin(origin);
    if (allowedSet.has(normalized)) {
      return callback(null, true);
    }
    return callback(new Error('Origin not allowed by CORS'));
  };
}

function resolveSecret(primaryEnvName, fallbackEnvName, devDefault) {
  const primary = process.env[primaryEnvName];
  if (primary && primary !== 'change_me') {
    return primary;
  }

  const fallback = fallbackEnvName ? process.env[fallbackEnvName] : undefined;
  if (fallback && fallback !== 'change_me') {
    return fallback;
  }

  if (isProduction) {
    throw new Error(
      `Missing or insecure required environment variable: ${primaryEnvName}`
    );
  }

  return devDefault;
}

const env = {
  nodeEnv: NODE_ENV,
  isProduction,
  isTest,
  port: parsePositiveInt(process.env.PORT, 5000),
  // MONGODB_URI is the documented name; retain MONGO_URI for existing deployments.
  mongoUri: process.env.MONGODB_URI || process.env.MONGO_URI || '',
  mongoDnsServers: (process.env.MONGODB_DNS_SERVERS || '')
    .split(',')
    .map((server) => server.trim())
    .filter(Boolean),
  mongoServerSelectionTimeoutMs: parsePositiveInt(
    process.env.MONGODB_SERVER_SELECTION_TIMEOUT_MS,
    10000
  ),
  mongoConnectRetries: parseNonNegativeInt(process.env.MONGODB_CONNECT_RETRIES, 2),
  clientUrl: process.env.CLIENT_URL || 'http://localhost:5173',
  allowedOrigins: resolveAllowedOrigins(),

  jwt: {
    accessSecret: resolveSecret(
      'JWT_ACCESS_SECRET',
      'JWT_SECRET',
      'dev-only-typerace-access-secret-change-in-production'
    ),
    refreshSecret: resolveSecret(
      'JWT_REFRESH_SECRET',
      null,
      'dev-only-typerace-refresh-secret-change-in-production'
    ),
    accessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN || '15m',
    refreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '7d',
    guestExpiresIn: process.env.GUEST_SESSION_EXPIRES_IN || '24h',
    issuer: process.env.JWT_ISSUER || 'typerace-auth',
    audience: process.env.JWT_AUDIENCE || 'typerace-api',
  },

  security: {
    bcryptSaltRounds: parsePositiveInt(process.env.BCRYPT_SALT_ROUNDS, isTest ? 4 : 12),
    passwordResetExpiresMinutes: parsePositiveInt(
      process.env.PASSWORD_RESET_EXPIRES_MINUTES,
      15
    ),
    refreshCookieName: process.env.REFRESH_COOKIE_NAME || 'typerace_refresh_token',
    csrfCookieName: process.env.CSRF_COOKIE_NAME || 'typerace_csrf_token',
    cookieSecure:
      process.env.COOKIE_SECURE !== undefined
        ? process.env.COOKIE_SECURE === 'true'
        : isProduction,
    cookieSameSite: process.env.COOKIE_SAME_SITE || (isProduction ? 'strict' : 'lax'),
    exposeResetTokenInDev: process.env.EXPOSE_RESET_TOKEN_IN_DEV === 'true',
  },

  rateLimit: {
    windowMs: parsePositiveInt(process.env.RATE_LIMIT_WINDOW_MS, 15 * 60 * 1000),
    authMax: parsePositiveInt(process.env.RATE_LIMIT_AUTH_MAX, 20),
    passwordResetMax: parsePositiveInt(process.env.RATE_LIMIT_PASSWORD_RESET_MAX, 5),
    guestMax: parsePositiveInt(process.env.RATE_LIMIT_GUEST_MAX, 30),
  },
};

env.DEV_ALLOWED_ORIGINS = DEV_ALLOWED_ORIGINS;
env.resolveAllowedOrigins = resolveAllowedOrigins;
env.createCorsOriginValidator = createCorsOriginValidator;
env.corsOriginValidator = createCorsOriginValidator(env.allowedOrigins);

module.exports = env;
