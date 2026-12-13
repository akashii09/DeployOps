const DATE_TIME_FORMATTER = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

const LABELS = Object.freeze({
  // Environments
  development: 'Development',
  staging: 'Staging',
  production: 'Production',
  // Deployment statuses
  pending: 'Pending',
  in_progress: 'In progress',
  successful: 'Successful',
  failed: 'Failed',
  // Incident statuses
  open: 'Open',
  acknowledged: 'Acknowledged',
  investigating: 'Investigating',
  resolved: 'Resolved',
  closed: 'Closed',
  // Incident severities
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  critical: 'Critical',
  // Roles
  admin: 'Admin',
  developer: 'Developer',
  viewer: 'Viewer',
  // Service active status
  active: 'Active',
  inactive: 'Inactive',
});

export function formatLabel(value) {
  if (!value) {
    return 'Unknown';
  }
  return LABELS[value] || String(value).replace(/_/g, ' ');
}

export function formatDateTime(value) {
  if (!value) {
    return '—';
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '—';
  }
  return DATE_TIME_FORMATTER.format(date);
}

export function formatShortSha(sha) {
  if (!sha || typeof sha !== 'string') {
    return '—';
  }
  return sha.slice(0, 7);
}

export function resolveServiceName(serviceId, servicesMap) {
  if (!serviceId) {
    return 'Unknown service';
  }
  const found = servicesMap?.[String(serviceId)];
  return found?.name || 'Service unavailable';
}

export function formatOwnerDisplay(ownerId, currentUserId) {
  if (!ownerId) {
    return 'Unknown';
  }
  const normalizedOwner = String(ownerId);
  if (currentUserId && normalizedOwner === String(currentUserId)) {
    return 'You';
  }
  if (normalizedOwner.length <= 12) {
    return normalizedOwner;
  }
  return `${normalizedOwner.slice(0, 6)}...${normalizedOwner.slice(-4)}`;
}

export function truncateText(value, maxLength = 90) {
  if (!value || typeof value !== 'string' || !value.trim()) {
    return 'No description';
  }
  const trimmed = value.trim();
  if (trimmed.length <= maxLength) {
    return trimmed;
  }
  return `${trimmed.slice(0, maxLength).trimEnd()}...`;
}
