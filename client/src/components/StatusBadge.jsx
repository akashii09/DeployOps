import { formatLabel } from '../utils/formatters';

const TONE_MAP = Object.freeze({
  // Deployment statuses
  pending: 'neutral',
  in_progress: 'info',
  successful: 'success',
  failed: 'danger',
  // Incident statuses
  open: 'danger',
  acknowledged: 'warning',
  investigating: 'info',
  resolved: 'success',
  closed: 'neutral',
  // Incident severities
  low: 'neutral',
  medium: 'warning',
  high: 'orange',
  critical: 'danger',
  // Environments
  development: 'neutral',
  staging: 'info',
  production: 'purple',
  // Roles
  admin: 'purple',
  developer: 'info',
  viewer: 'neutral',
  // Service active status
  active: 'success',
  inactive: 'neutral',
});

function StatusBadge({ value, prefix }) {
  const tone = TONE_MAP[value] || 'neutral';
  const label = formatLabel(value);

  return (
    <span className={`badge badge-${tone}`}>
      {prefix ? `${prefix}: ${label}` : label}
    </span>
  );
}

export default StatusBadge;
