const mongoose = require('mongoose');
const env = require('./env');

/**
 * Connect to MongoDB using the configured URI.
 * @param {string} [uri] - Optional override URI (used in tests/scripts).
 * @returns {Promise<typeof mongoose>}
 */
async function connectDB(uri = env.mongoUri) {
  if (!uri) {
    throw new Error('MONGO_URI is not configured.');
  }

  mongoose.set('strictQuery', true);
  return mongoose.connect(uri);
}

/**
 * Gracefully close the active MongoDB connection.
 * @returns {Promise<void>}
 */
async function disconnectDB() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}

module.exports = {
  connectDB,
  disconnectDB,
};
