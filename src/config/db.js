const mongoose = require('mongoose');
const dotenv = require('dotenv');

dotenv.config();

const READY_STATES = {
  0: 'disconnected',
  1: 'connected',
  2: 'connecting',
  3: 'disconnecting',
};

/**
 * Connect to MongoDB using Mongoose and the MONGODB_URI environment variable.
 * @returns {Promise<import('mongoose').Connection|null>}
 */
const connectDB = async () => {
  const mongoUri = process.env.MONGODB_URI;

  if (!mongoUri) {
    console.error('[DB] MONGODB_URI is not defined in environment variables.');
    return null;
  }

  try {
    mongoose.set('strictQuery', true);

    const conn = await mongoose.connect(mongoUri, {
      serverSelectionTimeoutMS: 5000,
    });

    console.log(`[DB] MongoDB connected: ${conn.connection.host}/${conn.connection.name}`);
    return conn.connection;
  } catch (error) {
    console.error(`[DB] MongoDB connection error: ${error.message}`);
    if (process.env.REQUIRE_DB_ON_STARTUP === 'true') {
      process.exit(1);
    }
    return null;
  }
};

/**
 * Gracefully close the MongoDB connection.
 * @returns {Promise<void>}
 */
const disconnectDB = async () => {
  try {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.connection.close();
      console.log('[DB] MongoDB connection closed.');
    }
  } catch (error) {
    console.error(`[DB] Error closing MongoDB connection: ${error.message}`);
  }
};

/**
 * Return human-readable MongoDB connection state.
 * @returns {string}
 */
const getDBStatus = () => {
  return READY_STATES[mongoose.connection.readyState] || 'unknown';
};

module.exports = {
  connectDB,
  disconnectDB,
  getDBStatus,
};
