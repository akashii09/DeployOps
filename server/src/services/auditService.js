const AuditLog = require('../models/AuditLog');
const { serializeAuditLog } = require('../utils/auditLogSerializer');

const ALLOWED_SORT_FIELDS = new Set([
  'createdAt',
  'action',
  'targetModel',
  'status',
]);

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

/**
 * Lists immutable AuditLog entries with pagination, allowlisted sorting, and
 * strictly validated filters. Intended for admin-only consumption.
 */
async function listAuditLogs({ query = {} } = {}) {
  const {
    page = 1,
    limit = 20,
    action,
    targetModel,
    targetId,
    actor,
    actorType,
    status,
    from,
    to,
    sortBy = 'createdAt',
    sortOrder = 'desc',
  } = query;

  const filter = {};
  if (action) {
    filter.action = action;
  }
  if (targetModel) {
    filter.targetModel = targetModel;
  }
  if (targetId) {
    filter.targetId = targetId;
  }
  if (actor) {
    filter.actor = actor;
  }
  if (actorType) {
    filter.actorType = actorType;
  }
  if (status) {
    filter.status = status;
  }
  if (from || to) {
    filter.createdAt = {};
    if (from) {
      filter.createdAt.$gte = from;
    }
    if (to) {
      filter.createdAt.$lte = to;
    }
  }

  const sortField = ALLOWED_SORT_FIELDS.has(sortBy) ? sortBy : 'createdAt';
  const sortDirection = sortOrder === 'asc' ? 1 : -1;
  const sort = { [sortField]: sortDirection };
  const skip = (page - 1) * limit;

  const [total, entries] = await Promise.all([
    AuditLog.countDocuments(filter),
    AuditLog.find(filter).sort(sort).skip(skip).limit(limit),
  ]);

  const totalPages = total === 0 ? 0 : Math.ceil(total / limit);

  return {
    data: entries.map(serializeAuditLog),
    pagination: {
      page,
      limit,
      total,
      totalPages,
    },
  };
}

module.exports = {
  extractClientIp,
  recordAuditLog,
  listAuditLogs,
};
