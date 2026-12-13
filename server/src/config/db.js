const mongoose = require('mongoose');

/**
 * Redacts embedded username/password credentials from MongoDB URI strings
 * so connection errors can be logged safely without exposing secrets.
 */
function sanitizeMongoError(message) {
  return String(message || 'Unknown database connection error').replace(
    /(mongodb(?:\+srv)?:\/\/)([^@\s]+)@/gi,
    '$1***:***@'
  );
}

/**
 * Connects Mongoose to MongoDB Atlas using `process.env.MONGO_URI`.
 * Throws a sanitized error if the URI is missing or the connection fails.
 */
async function connectDB() {
  const mongoUri = process.env.MONGO_URI;

  if (!mongoUri || !mongoUri.trim()) {
    const missingUriError = new Error(
      'MONGO_URI environment variable is missing. Configure it before starting the server.'
    );
    console.error('MongoDB connection error:', missingUriError.message);
    throw missingUriError;
  }

  try {
    const conn = await mongoose.connect(mongoUri);
    console.log(
      `MongoDB connected: ${conn.connection.host}/${conn.connection.name}`
    );
    return conn;
  } catch (error) {
    const safeMessage = sanitizeMongoError(error.message);
    console.error('MongoDB connection failed:', safeMessage);
    throw new Error(`Database connection failed: ${safeMessage}`);
  }
}

/**
 * Cleanly closes the active Mongoose connection if open.
 */
async function disconnectDB() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}

module.exports = {
  connectDB,
  disconnectDB,
  sanitizeMongoError,
};
