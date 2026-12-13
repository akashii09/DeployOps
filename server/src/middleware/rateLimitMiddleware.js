const { rateLimit } = require('express-rate-limit');

/**
 * Builds a rate limiter for authentication routes (`register`, `login`).
 */
function createAuthRateLimiter({
  windowMs = 15 * 60 * 1000,
  limit = 20,
} = {}) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: {
      success: false,
      message: 'Too many authentication attempts. Please try again later.',
    },
  });
}

const authRateLimiter = createAuthRateLimiter();

/**
 * Builds a general rate limiter for `/api` routes with dashboard-friendly limits.
 */
function createApiRateLimiter({
  windowMs = 15 * 60 * 1000,
  limit = 300,
} = {}) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: {
      success: false,
      message: 'Too many requests. Please try again later.',
    },
  });
}

const apiRateLimiter = createApiRateLimiter();

module.exports = {
  createAuthRateLimiter,
  authRateLimiter,
  createApiRateLimiter,
  apiRateLimiter,
};
