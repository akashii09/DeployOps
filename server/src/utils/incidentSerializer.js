function extractId(value) {
  if (!value) {
    return null;
  }
  if (typeof value === 'object' && value._id) {
    return String(value._id);
  }
  return String(value);
}

/**
 * Serializes an Incident Mongoose document or lean object for API responses,
 * omitting internal Mongoose metadata (`__v`) and unrelated user/service fields.
 */
function serializeIncident(incident) {
  if (!incident) {
    return null;
  }

  const plain =
    typeof incident.toObject === 'function' ? incident.toObject() : incident;

  return {
    id: plain._id ? String(plain._id) : undefined,
    title: plain.title,
    description: plain.description,
    service: extractId(plain.service),
    deployment: extractId(plain.deployment),
    severity: plain.severity,
    status: plain.status,
    reportedBy: extractId(plain.reportedBy),
    assignedTo: extractId(plain.assignedTo),
    startedAt: plain.startedAt ?? null,
    resolvedAt: plain.resolvedAt ?? null,
    resolutionSummary: plain.resolutionSummary ?? '',
    createdAt: plain.createdAt,
    updatedAt: plain.updatedAt,
  };
}

/**
 * Serializes an IncidentTimeline Mongoose document or lean object.
 */
function serializeTimelineEntry(entry) {
  if (!entry) {
    return null;
  }

  const plain = typeof entry.toObject === 'function' ? entry.toObject() : entry;

  return {
    id: plain._id ? String(plain._id) : undefined,
    incident: extractId(plain.incident),
    eventType: plain.eventType,
    message: plain.message,
    author: extractId(plain.author),
    previousStatus: plain.previousStatus ?? null,
    newStatus: plain.newStatus ?? null,
    metadata: plain.metadata ?? {},
    createdAt: plain.createdAt,
    updatedAt: plain.updatedAt,
  };
}

module.exports = {
  serializeIncident,
  serializeTimelineEntry,
};
