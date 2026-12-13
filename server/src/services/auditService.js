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
}) {
  return AuditLog.create({
    actor,
    actorType,
    action,
    targetModel,
    targetId,
    status,
    ipAddress,
    metadata,
  });
}

module.exports = {
  extractClientIp,
  recordAuditLog,
};
