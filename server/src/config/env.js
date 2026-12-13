require('dotenv').config();

const MIN_JWT_SECRET_LENGTH = 32;

/**
 * Builds configuration values from an environment map without throwing on import,
 * so offline unit tests can inspect or override config safely.
 */
function buildEnv(source = process.env) {
  const jwtSecret =
    typeof source.JWT_SECRET === 'string' ? source.JWT_SECRET.trim() : '';
  const jwtExpiresIn =
    typeof source.JWT_EXPIRES_IN === 'string' && source.JWT_EXPIRES_IN.trim()
      ? source.JWT_EXPIRES_IN.trim()
      : '30m';

  return {
    port: Number(source.PORT) || 5001,
    nodeEnv: source.NODE_ENV || 'development',
    mongoUri: source.MONGO_URI || '',
    clientUrl: source.CLIENT_URL || 'http://localhost:5173',
    jwtSecret,
    jwtExpiresIn,
  };
}

/**
 * Validates required secrets for actual server startup without ever exposing
 * secret values in error messages or logs.
 */
function validateStartupEnv(source = process.env) {
  const current = buildEnv(source);

  if (!current.jwtSecret) {
    throw new Error(
      'JWT_SECRET environment variable is required for server startup.'
    );
  }

  const nonWhitespaceLength = current.jwtSecret.replace(/\s+/g, '').length;
  if (nonWhitespaceLength < MIN_JWT_SECRET_LENGTH) {
    throw new Error(
      `JWT_SECRET must contain at least ${MIN_JWT_SECRET_LENGTH} non-whitespace characters.`
    );
  }

  return current;
}

const env = {
  ...buildEnv(process.env),
  MIN_JWT_SECRET_LENGTH,
  buildEnv,
  validateStartupEnv,
};

module.exports = env;
