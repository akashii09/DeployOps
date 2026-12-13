const AuditLog = require('../models/AuditLog');

/**
 * Extracts a bounded client IP string from an Express request.
 */
function extractClientIp(req) {
  if (!req) {
    return null;
  }

  const rawIp = req.ip || (req.socket && req.socket.remoteAddress) || null;
  if (!rawIp) {
    return null;
  }

  return String(rawIp).slice(0, 45);
}

/**
 * Appends an immutable audit entry to the AuditLog collection.
 * Supports an optional Mongoose `session` for transactional writes while
 * keeping non-transactional call sites unchanged.
 * Errors propagate to the caller so audit failures are never silently swallowed.
 */
async function recordAuditLog({
  actor = null,
  actorType = actor ? 'user' : 'system',
  action,
  targetModel,
  targetId = null,
  status = 'success',
  ipAddress = null,
  metadata = {},
  session = undefined,
}) {
  const entry = {
    actor,
    actorType,
    action,
    targetModel,
    targetId,
    status,
    ipAddress,
    metadata,
  };

  if (session) {
    const created = await AuditLog.create([entry], { session });
    return Array.isArray(created) ? created[0] : created;
  }

  return AuditLog.create(entry);
}

module.exports = {
  extractClientIp,
  recordAuditLog,
};
