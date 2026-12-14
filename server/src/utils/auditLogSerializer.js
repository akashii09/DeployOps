const SENSITIVE_KEY_PATTERNS = [
  'password',
  'passcode',
  'passphrase',
  'pwd',
  'token',
  'secret',
  'apikey',
  'privatekey',
  'secretkey',
  'authorization',
  'cookie',
  'credential',
  'mongouri',
  'connectionstring',
];

function isSensitiveMetadataKey(key) {
  const normalized = String(key)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

  return SENSITIVE_KEY_PATTERNS.some((pattern) => normalized.includes(pattern));
}

function extractId(value) {
  if (!value) {
    return null;
  }
  if (typeof value === 'object' && value._id) {
    return String(value._id);
  }
  return String(value);
}

function serializeActor(actor) {
  if (!actor) {
    return null;
  }

  if (
    typeof actor === 'object' &&
    actor._id &&
    (actor.name !== undefined || actor.email !== undefined)
  ) {
    return {
      id: String(actor._id),
      ...(actor.name !== undefined ? { name: actor.name } : {}),
      ...(actor.email !== undefined ? { email: actor.email } : {}),
    };
  }

  return extractId(actor);
}

/**
 * Recursively clones and sanitizes metadata objects/arrays without mutating
 * the source AuditLog document, stripping sensitive credential/token keys.
 */
function sanitizeMetadataValue(value, seen = new WeakSet()) {
  if (value === null || value === undefined) {
    return value;
  }

  if (value instanceof Date) {
    return new Date(value.getTime());
  }

  if (
    typeof value === 'object' &&
    (typeof value.toHexString === 'function' || value._bsontype === 'ObjectId')
  ) {
    return String(value);
  }

  if (typeof value !== 'object') {
    return value;
  }

  if (seen.has(value)) {
    return undefined;
  }
  seen.add(value);

  if (Array.isArray(value)) {
    return value
      .map((item) => sanitizeMetadataValue(item, seen))
      .filter((item) => item !== undefined);
  }

  if (typeof value.toObject === 'function') {
    return sanitizeMetadataValue(value.toObject(), seen);
  }

  const sanitized = {};
  for (const key of Object.keys(value)) {
    if (isSensitiveMetadataKey(key)) {
      continue;
    }
    const cleaned = sanitizeMetadataValue(value[key], seen);
    if (cleaned !== undefined) {
      sanitized[key] = cleaned;
    }
  }
  return sanitized;
}

function sanitizeMetadata(metadata) {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    return {};
  }
  return sanitizeMetadataValue(metadata) || {};
}

/**
 * Serializes an AuditLog Mongoose document or lean object for Admin API
 * responses, omitting `__v` and sensitive nested metadata fields.
 */
function serializeAuditLog(entry) {
  if (!entry) {
    return null;
  }

  const plain =
    typeof entry.toObject === 'function' ? entry.toObject() : entry;

  return {
    id: plain._id ? String(plain._id) : undefined,
    actor: serializeActor(plain.actor),
    actorType: plain.actorType,
    action: plain.action,
    targetModel: plain.targetModel,
    targetId: extractId(plain.targetId),
    status: plain.status,
    ipAddress: plain.ipAddress ?? null,
    metadata: sanitizeMetadata(plain.metadata),
    createdAt: plain.createdAt,
  };
}

module.exports = {
  sanitizeMetadata,
  serializeAuditLog,
};
