const jwt = require('jsonwebtoken');
const env = require('../config/env');
const User = require('../models/User');
const ApiError = require('../utils/ApiError');

/**
 * Verifies a Bearer JWT token, loads the current user from MongoDB,
 * ensures the account is active, and attaches the user to `req.user`.
 */
async function authenticate(req, _res, next) {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return next(new ApiError(401, 'Authentication required'));
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    return next(new ApiError(401, 'Authentication required'));
  }

  const { jwtSecret } = env.buildEnv();
  if (!jwtSecret) {
    return next(new ApiError(500, 'Authentication configuration is missing'));
  }

  let decoded;
  try {
    decoded = jwt.verify(token, jwtSecret, { algorithms: ['HS256'] });
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return next(new ApiError(401, 'Token has expired'));
    }
    return next(new ApiError(401, 'Invalid authentication token'));
  }

  const userId = decoded && decoded.sub;
  if (!userId) {
    return next(new ApiError(401, 'Invalid authentication token'));
  }

  const user = await User.findById(userId);
  if (!user) {
    return next(new ApiError(401, 'Authentication failed: user not found'));
  }

  if (!user.isActive) {
    return next(new ApiError(403, 'Account is inactive'));
  }

  req.user = user;
  return next();
}

module.exports = {
  authenticate,
};
