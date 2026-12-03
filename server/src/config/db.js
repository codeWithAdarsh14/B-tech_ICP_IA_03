const mongoose = require('mongoose');
const env = require('./env');

let connectionPromise = null;
const DATABASE_NAME = 'typerace';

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

mongoose.connection.on('connected', () => {
  const databaseName = mongoose.connection.name || 'configured database';
  console.info(`[Database] Connected to ${databaseName}.`);
});

mongoose.connection.on('disconnected', () => {
  console.warn('[Database] MongoDB connection was closed.');
});

mongoose.connection.on('error', (error) => {
  // Do not print the driver error: some errors include connection details.
  console.error(`[Database] MongoDB connection error (${error?.name || 'Error'}).`);
});

/**
 * Connect to MongoDB using the configured URI.
 * @param {string} [uri] - Optional override URI (used in tests/scripts).
 * @param {object} [options] - Mongoose connection options (e.g. test timeouts).
 * @returns {Promise<typeof mongoose>}
 */
function connectDB(uri = env.mongoUri, options = {}) {
  if (typeof uri !== 'string' || !uri.trim()) {
    return Promise.reject(new Error('MONGODB_URI (or legacy MONGO_URI) is not configured.'));
  }

  const normalizedUri = uri.trim();
  const uriDatabaseName = getDatabaseNameFromUri(normalizedUri);
  if (uriDatabaseName && uriDatabaseName !== DATABASE_NAME) {
    return Promise.reject(new Error(`MongoDB URI must target the ${DATABASE_NAME} database.`));
  }

  if (mongoose.connection.readyState === 1) return Promise.resolve(mongoose);
  if (connectionPromise) return connectionPromise;

  mongoose.set('strictQuery', true);
  connectionPromise = mongoose
    .connect(normalizedUri, { ...options, dbName: DATABASE_NAME })
    .then(() => mongoose)
    .catch(async (error) => {
      await mongoose.disconnect().catch(() => {});
      const errorType = error && error.name ? error.name : 'Error';
      throw new Error(
        `MongoDB connection failed (${errorType}). Check MONGODB_URI (or legacy MONGO_URI), Atlas network access, and database credentials.`
      );
    })
    .finally(() => {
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
    await mongoose.disconnect();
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
  DATABASE_NAME,
};
