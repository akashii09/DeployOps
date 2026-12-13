const ApiError = require('../utils/ApiError');

/**
 * Role-based authorization middleware.
 * Must run after `authenticate` so `req.user` is already populated.
 */
function authorize(...allowedRoles) {
  return (req, _res, next) => {
    if (!req.user) {
      return next(new ApiError(401, 'Authentication required'));
    }

    if (!allowedRoles.includes(req.user.role)) {
      return next(
        new ApiError(403, 'You do not have permission to perform this action')
      );
    }

    return next();
  };
}

module.exports = {
  authorize,
};
