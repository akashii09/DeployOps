const ROLES = Object.freeze(['admin', 'developer', 'viewer']);

const ENVIRONMENTS = Object.freeze(['development', 'staging', 'production']);

const DEPLOYMENT_STATUSES = Object.freeze([
  'pending',
  'in_progress',
  'successful',
  'failed',
]);

const INCIDENT_SEVERITIES = Object.freeze(['low', 'medium', 'high', 'critical']);

const INCIDENT_STATUSES = Object.freeze([
  'open',
  'acknowledged',
  'investigating',
  'resolved',
  'closed',
]);

const TIMELINE_EVENT_TYPES = Object.freeze([
  'created',
  'status_change',
  'severity_change',
  'assignment',
  'comment',
  'deployment_linked',
  'resolved',
]);

const AUDIT_ACTOR_TYPES = Object.freeze(['user', 'system']);

const AUDIT_TARGET_MODELS = Object.freeze([
  'User',
  'Service',
  'Deployment',
  'Incident',
  'IncidentTimeline',
  'System',
]);

module.exports = {
  ROLES,
  ENVIRONMENTS,
  DEPLOYMENT_STATUSES,
  INCIDENT_SEVERITIES,
  INCIDENT_STATUSES,
  TIMELINE_EVENT_TYPES,
  AUDIT_ACTOR_TYPES,
  AUDIT_TARGET_MODELS,
};
