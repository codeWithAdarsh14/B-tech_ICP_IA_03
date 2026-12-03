const dns = require('dns');
const mongoose = require('mongoose');
const env = require('./env');

let connectionPromise = null;
let hasConnected = false;
let intentionalDisconnect = false;

const DATABASE_NAME = 'typerace';
const DEFAULT_FALLBACK_DNS_SERVERS = ['8.8.8.8', '1.1.1.1'];
const RECOVERABLE_DNS_CODES = new Set([
  'ECONNREFUSED',
  'EREFUSED',
  'ETIMEOUT',
  'ESERVFAIL',
]);

function getDatabaseNameFromUri(uri) {
  const schemeEnd = uri.indexOf('://');
  if (schemeEnd < 0) return null;
  const authorityStart = schemeEnd + 3;
  const pathStart = uri.indexOf('/', authorityStart);
  if (pathStart < 0) return null;

  const queryStart = uri.indexOf('?', pathStart);
  const fragmentStart = uri.indexOf('#', pathStart);
  const pathEnd = [queryStart, fragmentStart]
    .filter((index) => index >= 0)
    .reduce((end, index) => Math.min(end, index), uri.length);
  const encodedName = uri.slice(pathStart + 1, pathEnd).split('/')[0];
  if (!encodedName) return null;

  try {
    return decodeURIComponent(encodedName);
  } catch (_) {
    return encodedName;
  }
}

function getSrvHostFromUri(uri) {
  if (!uri.startsWith('mongodb+srv://')) return null;
  const withoutScheme = uri.slice('mongodb+srv://'.length);
  const atIndex = withoutScheme.lastIndexOf('@');
  const hostAndRest = atIndex >= 0 ? withoutScheme.slice(atIndex + 1) : withoutScheme;
  const host = hostAndRest.split(/[/?#]/)[0].trim();
  return host || null;
}

function hasTemplatePlaceholders(uri) {
  return /<(username|password|cluster-host)>/i.test(uri);
}

function sanitizeMongoText(text) {
  if (!text) return '';
  return String(text)
    .replace(/mongodb(\+srv)?:\/\/[^\s'"]+/gi, '[redacted-uri]')
    .replace(/[^\s/:@'"]+:[^\s/@'"]+@/g, '***:***@');
}

function extractReasonDetails(error) {
  const servers = error?.reason?.servers;
  if (!servers || typeof servers.entries !== 'function') {
    return '';
  }
  const details = [];
  for (const [, serverDesc] of servers.entries()) {
    const serverErr = serverDesc?.error;
    if (serverErr) {
      const part = [serverErr.name, serverErr.code, serverErr.message]
        .filter(Boolean)
        .join(': ');
      if (part) details.push(part);
    }
  }
  return details.join('; ');
}

function classifyMongoError(error) {
  const errorName = error?.name || 'Error';
  const code = error?.code !== undefined ? String(error.code) : '';
  const codeName = error?.codeName || '';
  const rawMessage = error?.message || '';
  const reasonDetails = extractReasonDetails(error);
  const combined = `${errorName} ${code} ${codeName} ${rawMessage} ${reasonDetails}`;
  const sanitizedDetail = sanitizeMongoText(reasonDetails || rawMessage);

  if (
    /querySrv|queryTxt|getaddrinfo/i.test(combined) ||
    ['ENOTFOUND', 'ECONNREFUSED', 'EREFUSED', 'ESERVFAIL'].includes(code) &&
      /srv|dns|host/i.test(combined)
  ) {
    return {
      category: 'DNS_ERROR',
      retryable: false,
      message: `MongoDB DNS resolution failed (${code || errorName}). Verify cluster hostname, internet connectivity, or set MONGODB_DNS_SERVERS (e.g. 8.8.8.8,1.1.1.1).`,
    };
  }

  if (
    code === '18' ||
    codeName === 'AuthenticationFailed' ||
    /authentication failed|bad auth|auth failed|scram/i.test(combined)
  ) {
    return {
      category: 'AUTH_ERROR',
      retryable: false,
      message: `MongoDB authentication failed (${codeName || code || errorName}). Verify database username, password, URL-encoding of special characters, and user permissions.`,
    };
  }

  if (
    errorName === 'MongoNetworkTimeoutError' ||
    code === 'ETIMEDOUT' ||
    /timed out|server selection timed out/i.test(combined)
  ) {
    return {
      category: 'TIMEOUT_ERROR',
      retryable: true,
      message: `MongoDB connection timed out (${errorName}). Check Atlas Network Access (IP access list), firewall/VPN, and cluster status.`,
    };
  }

  if (
    errorName === 'MongoNetworkError' ||
    ['ECONNREFUSED', 'ECONNRESET', 'EHOSTUNREACH', 'ENETUNREACH'].includes(code) ||
    /ssl|tls|certificate/i.test(combined)
  ) {
    return {
      category: 'NETWORK_ERROR',
      retryable: true,
      message: `MongoDB network/TLS error (${code || errorName}). Check network connectivity, firewall/VPN, and Atlas IP access list.`,
    };
  }

  return {
    category: 'CONNECTION_ERROR',
    retryable: false,
    message: `MongoDB connection failed (${errorName}${code ? `/${code}` : ''})${
      sanitizedDetail ? `: ${sanitizedDetail}` : '.'
    }`,
  };
}

async function ensureSrvDnsReady(uri, dnsServersOption) {
  const srvHost = getSrvHostFromUri(uri);
  if (!srvHost) return;

  const configuredServers =
    Array.isArray(dnsServersOption) && dnsServersOption.length > 0
      ? dnsServersOption
      : env.mongoDnsServers;

  if (configuredServers.length > 0) {
    dns.setServers(configuredServers);
    return;
  }

  try {
    await dns.promises.resolveSrv(`_mongodb._tcp.${srvHost}`);
  } catch (err) {
    const activeServers = dns.getServers();
    const onlyLoopback =
      activeServers.length > 0 &&
      activeServers.every((addr) => addr === '127.0.0.1' || addr === '::1');

    if (RECOVERABLE_DNS_CODES.has(err?.code) || onlyLoopback) {
      console.warn(
        `[Database] SRV lookup via system DNS (${activeServers.join(', ') || 'default'}) failed (${
          err?.code || 'Error'
        }); switching to fallback DNS servers (${DEFAULT_FALLBACK_DNS_SERVERS.join(', ')}).`
      );
      dns.setServers(DEFAULT_FALLBACK_DNS_SERVERS);
      await dns.promises.resolveSrv(`_mongodb._tcp.${srvHost}`);
      return;
    }

    throw err;
  }
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

mongoose.connection.on('connected', () => {
  hasConnected = true;
  intentionalDisconnect = false;
  const databaseName = mongoose.connection.name || 'configured database';
  console.info(`[Database] Connected to ${databaseName}.`);
});

mongoose.connection.on('reconnected', () => {
  const databaseName = mongoose.connection.name || 'configured database';
  console.info(`[Database] Reconnected to ${databaseName}.`);
});

mongoose.connection.on('disconnected', () => {
  if (intentionalDisconnect) {
    console.info('[Database] Disconnected from MongoDB.');
  } else if (hasConnected) {
    console.warn('[Database] Unexpected MongoDB disconnection. Waiting for driver recovery...');
  }
  hasConnected = false;
});

mongoose.connection.on('error', (error) => {
  const classified = classifyMongoError(error);
  console.error(`[Database] ${classified.category}: ${classified.message}`);
});

/**
 * Connect to MongoDB using the configured URI.
 * @param {string} [uri] - Optional override URI (used in tests/scripts).
 * @param {object} [options] - Mongoose connection options and optional retry/DNS settings.
 * @returns {Promise<typeof mongoose>}
 */
function connectDB(uri = env.mongoUri, options = {}) {
  if (typeof uri !== 'string' || !uri.trim()) {
    return Promise.reject(new Error('MONGODB_URI (or legacy MONGO_URI) is not configured.'));
  }

  const normalizedUri = uri.trim();
  if (hasTemplatePlaceholders(normalizedUri)) {
    return Promise.reject(
      new Error(
        'MONGODB_URI still contains template placeholders (<username>, <password>, or <cluster-host>). Update server/.env with real MongoDB credentials.'
      )
    );
  }

  const uriDatabaseName = getDatabaseNameFromUri(normalizedUri);
  if (uriDatabaseName && uriDatabaseName !== DATABASE_NAME) {
    return Promise.reject(new Error(`MongoDB URI must target the ${DATABASE_NAME} database.`));
  }

  if (mongoose.connection.readyState === 1) return Promise.resolve(mongoose);
  if (connectionPromise) return connectionPromise;

  const {
    maxRetries: optionMaxRetries,
    dnsServers,
    ...mongooseUserOptions
  } = options;

  const serverSelectionTimeoutMS =
    mongooseUserOptions.serverSelectionTimeoutMS ?? env.mongoServerSelectionTimeoutMs;
  const maxRetries =
    optionMaxRetries !== undefined
      ? optionMaxRetries
      : serverSelectionTimeoutMS < 1000
        ? 0
        : env.mongoConnectRetries;

  const connectOptions = {
    serverSelectionTimeoutMS,
    connectTimeoutMS: mongooseUserOptions.connectTimeoutMS ?? serverSelectionTimeoutMS,
    socketTimeoutMS: 45000,
    maxPoolSize: 10,
    ...mongooseUserOptions,
    dbName: DATABASE_NAME,
  };

  mongoose.set('strictQuery', true);

  connectionPromise = (async () => {
    let lastClassified = null;

    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      try {
        intentionalDisconnect = false;
        await ensureSrvDnsReady(normalizedUri, dnsServers);
        await mongoose.connect(normalizedUri, connectOptions);
        return mongoose;
      } catch (error) {
        intentionalDisconnect = true;
        await mongoose.disconnect().catch(() => {});
        intentionalDisconnect = false;

        lastClassified = classifyMongoError(error);
        if (!lastClassified.retryable || attempt >= maxRetries) {
          throw new Error(lastClassified.message);
        }

        const backoffMs = Math.min(1000 * (attempt + 1), 3000);
        console.warn(
          `[Database] ${lastClassified.category} on attempt ${attempt + 1}/${
            maxRetries + 1
          }. Retrying in ${backoffMs}ms...`
        );
        await delay(backoffMs);
      }
    }

    throw new Error(lastClassified?.message || 'MongoDB connection failed.');
  })().finally(() => {
    connectionPromise = null;
  });

  return connectionPromise;
}

/**
 * Gracefully close the active MongoDB connection.
 * @returns {Promise<void>}
 */
async function disconnectDB() {
  if (connectionPromise) {
    try {
      await connectionPromise;
    } catch (_) {
      // Connection failures are reported by connectDB with a sanitized error.
    }
  }
  if (mongoose.connection.readyState !== 0) {
    intentionalDisconnect = true;
    try {
      await mongoose.disconnect();
    } finally {
      intentionalDisconnect = false;
    }
  }
}

function getDBHealth() {
  const connected = mongoose.connection.readyState === 1;
  return {
    connected,
    readyState: mongoose.connection.readyState,
    database: connected ? mongoose.connection.name : null,
  };
}

module.exports = {
  connectDB,
  disconnectDB,
  getDBHealth,
  classifyMongoError,
  sanitizeMongoText,
  DATABASE_NAME,
};
