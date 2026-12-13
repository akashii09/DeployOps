/**
 * Express middleware factory that validates `req.body` against a Zod schema.
 * Parsed (trimmed/normalized) data replaces `req.body` so downstream handlers
 * receive only validated fields.
 */
function validateBody(schema) {
  return (req, _res, next) => {
    const result = schema.safeParse(req.body);
    if (!result.success) {
      return next(result.error);
    }

    req.body = result.data;
    return next();
  };
}

/**
 * Express middleware factory that validates `req.query` against a Zod schema.
 * Stores validated values on `req.validatedQuery` (Express 5 `req.query` is read-only).
 */
function validateQuery(schema) {
  return (req, _res, next) => {
    const result = schema.safeParse(req.query);
    if (!result.success) {
      return next(result.error);
    }

    req.validatedQuery = result.data;
    return next();
  };
}

/**
 * Express middleware factory that validates `req.params` against a Zod schema.
 */
function validateParams(schema) {
  return (req, _res, next) => {
    const result = schema.safeParse(req.params);
    if (!result.success) {
      return next(result.error);
    }

    req.params = result.data;
    return next();
  };
}

module.exports = {
  validateBody,
  validateQuery,
  validateParams,
};
