const ApiError = require('../utils/ApiError');

/**
 * Catch-all handler for unknown routes.
 */
function notFoundHandler(req, _res, next) {
  next(new ApiError(404, `Route not found: ${req.method} ${req.originalUrl}`));
}

/**
 * Centralized Express error handler.
 * Maps known operational, validation, JWT, duplicate-key, and write-conflict
 * errors to safe JSON responses without leaking secrets, stack traces, or DB internals.
 */
function errorHandler(err, _req, res, _next) {
  if (err instanceof ApiError) {
    return res.status(err.statusCode).json({
      success: false,
      message: err.message,
      ...(err.errors ? { errors: err.errors } : {}),
    });
  }

  if (err && err.name === 'ZodError') {
    const formattedErrors = (err.issues || []).map((issue) => ({
      field: issue.path.join('.'),
      message: issue.message,
    }));

    return res.status(400).json({
      success: false,
      message: 'Validation failed',
      errors: formattedErrors,
    });
  }

  if (err && err.name === 'ValidationError') {
    const formattedErrors = Object.entries(err.errors || {}).map(
      ([field, detail]) => ({
        field,
        message: detail.message,
      })
    );

    return res.status(400).json({
      success: false,
      message: 'Validation failed',
      errors: formattedErrors,
    });
  }

  if (err && err.name === 'CastError') {
    return res.status(400).json({
      success: false,
      message: `Invalid value for ${err.path || 'parameter'}`,
    });
  }

  if (err && err.code === 11000) {
    const duplicateField = err.keyPattern
      ? Object.keys(err.keyPattern).join(' and ')
      : 'resource';
    return res.status(409).json({
      success: false,
      message: `A record with this ${duplicateField} already exists`,
    });
  }

  if (err && (err.code === 112 || err.codeName === 'WriteConflict')) {
    return res.status(409).json({
      success: false,
      message:
        'A concurrent update conflicted with this request. Please refresh and try again.',
    });
  }

  if (
    err &&
    (err.name === 'JsonWebTokenError' || err.name === 'TokenExpiredError')
  ) {
    return res.status(401).json({
      success: false,
      message:
        err.name === 'TokenExpiredError'
          ? 'Token has expired'
          : 'Invalid authentication token',
    });
  }

  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({
      success: false,
      message: 'Malformed JSON request body',
    });
  }

  console.error('Unhandled server error:', err && err.message ? err.message : err);

  return res.status(500).json({
    success: false,
    message: 'Internal server error',
  });
}

module.exports = {
  notFoundHandler,
  errorHandler,
};
