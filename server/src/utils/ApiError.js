/**
 * Custom operational HTTP error used by services, middleware, and controllers
 * so the centralized error handler can return consistent JSON responses.
 */
class ApiError extends Error {
  constructor(statusCode, message, errors = undefined) {
    super(message);
    this.name = 'ApiError';
    this.statusCode = statusCode;
    if (errors !== undefined) {
      this.errors = errors;
    }
  }
}

module.exports = ApiError;
