export const TOKEN_STORAGE_KEY = 'deployops_token';

export const AUTH_SESSION_EXPIRED_EVENT = 'deployops:session-expired';

export const ROLES = Object.freeze(['admin', 'developer', 'viewer']);

export const ENVIRONMENTS = Object.freeze([
  'development',
  'staging',
  'production',
]);

export const DEPLOYMENT_STATUSES = Object.freeze([
  'pending',
  'in_progress',
  'successful',
  'failed',
]);

export const INCIDENT_SEVERITIES = Object.freeze([
  'low',
  'medium',
  'high',
  'critical',
]);

export const INCIDENT_STATUSES = Object.freeze([
  'open',
  'acknowledged',
  'investigating',
  'resolved',
  'closed',
]);
