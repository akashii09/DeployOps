import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import axios from 'axios';
import {
  AlertCircle,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  RefreshCw,
  ScrollText,
  ShieldAlert,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import DashboardLayout from '../layouts/DashboardLayout';
import { listAuditLogs } from '../services/auditService';
import { extractApiError } from '../utils/apiHelpers';
import { formatDateTime, formatLabel } from '../utils/formatters';

const OBJECT_ID_REGEX = /^[a-fA-F0-9]{24}$/;
const DATE_INPUT_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const TARGET_MODELS = Object.freeze([
  'User',
  'Service',
  'Deployment',
  'Incident',
  'IncidentTimeline',
  'System',
]);

const ACTOR_TYPES = Object.freeze(['user', 'system']);
const AUDIT_STATUSES = Object.freeze(['success', 'failure']);

const SORT_BY_OPTIONS = Object.freeze([
  { value: 'createdAt', label: 'Timestamp' },
  { value: 'action', label: 'Action' },
  { value: 'targetModel', label: 'Target model' },
  { value: 'status', label: 'Status' },
]);

const LIMIT_OPTIONS = Object.freeze([20, 50, 100]);

const DEFAULT_FILTERS = Object.freeze({
  page: 1,
  limit: 20,
  action: '',
  targetModel: 'all',
  targetId: '',
  actor: '',
  actorType: 'all',
  status: 'all',
  fromDate: '',
  toDate: '',
  sortBy: 'createdAt',
  sortOrder: 'desc',
});

const AUDIT_STATUS_TONES = Object.freeze({
  success: 'success',
  failure: 'danger',
});

const AUDIT_ACTOR_TYPE_TONES = Object.freeze({
  user: 'info',
  system: 'purple',
});

const AUDIT_LABELS = Object.freeze({
  success: 'Success',
  failure: 'Failure',
  user: 'User',
  system: 'System',
});

function AuditStatusBadge({ value }) {
  const tone = AUDIT_STATUS_TONES[value] || 'neutral';
  const label = AUDIT_LABELS[value] || formatLabel(value);
  return <span className={`badge badge-${tone}`}>{label}</span>;
}

function ActorTypeBadge({ value }) {
  const tone = AUDIT_ACTOR_TYPE_TONES[value] || 'neutral';
  const label = AUDIT_LABELS[value] || formatLabel(value);
  return <span className={`badge badge-${tone}`}>{label}</span>;
}

function ActorDisplay({ actor }) {
  if (!actor) {
    return <span className="audit-actor-system">System</span>;
  }

  if (typeof actor === 'string') {
    return <span className="audit-mono-id">{actor}</span>;
  }

  if (typeof actor === 'object') {
    const primary = actor.name || actor.email || actor.id || 'Unknown user';
    const secondaryParts = [];
    if (actor.name && actor.email) {
      secondaryParts.push(actor.email);
    }
    if (actor.id && actor.id !== primary) {
      secondaryParts.push(actor.id);
    }

    return (
      <div className="audit-actor-cell">
        <span className="audit-actor-primary">{primary}</span>
        {secondaryParts.length > 0 && (
          <span className="audit-actor-secondary">
            {secondaryParts.join(' · ')}
          </span>
        )}
      </div>
    );
  }

  return <span className="audit-muted-value">—</span>;
}

function hasMetadataEntries(metadata) {
  return Boolean(
    metadata &&
      typeof metadata === 'object' &&
      !Array.isArray(metadata) &&
      Object.keys(metadata).length > 0
  );
}

function formatMetadataJson(metadata) {
  if (!hasMetadataEntries(metadata)) {
    return null;
  }
  try {
    return JSON.stringify(metadata, null, 2);
  } catch {
    return String(metadata);
  }
}

function MetadataDetailPanel({ id, entry }) {
  const formattedJson = formatMetadataJson(entry.metadata);

  return (
    <div id={id} className="audit-metadata-panel">
      <div className="audit-metadata-header">
        <span className="audit-metadata-title">Metadata</span>
        {entry.id && (
          <span className="audit-metadata-entry-id">Log ID: {entry.id}</span>
        )}
      </div>
      {formattedJson ? (
        <pre className="audit-metadata-pre">{formattedJson}</pre>
      ) : (
        <p className="audit-metadata-empty">No metadata recorded for this event.</p>
      )}
    </div>
  );
}

function buildAuditQueryParams(activeFilters) {
  const trimmedAction = activeFilters.action.trim();
  const trimmedTargetId = activeFilters.targetId.trim();
  const trimmedActor = activeFilters.actor.trim();

  const from =
    activeFilters.fromDate && DATE_INPUT_REGEX.test(activeFilters.fromDate)
      ? `${activeFilters.fromDate}T00:00:00.000Z`
      : undefined;
  const to =
    activeFilters.toDate && DATE_INPUT_REGEX.test(activeFilters.toDate)
      ? `${activeFilters.toDate}T23:59:59.999Z`
      : undefined;

  return {
    page: activeFilters.page,
    limit: activeFilters.limit,
    action: trimmedAction || undefined,
    targetModel:
      activeFilters.targetModel === 'all'
        ? undefined
        : activeFilters.targetModel,
    targetId: trimmedTargetId || undefined,
    actor: trimmedActor || undefined,
    actorType:
      activeFilters.actorType === 'all' ? undefined : activeFilters.actorType,
    status: activeFilters.status === 'all' ? undefined : activeFilters.status,
    from,
    to,
    sortBy: activeFilters.sortBy,
    sortOrder: activeFilters.sortOrder,
  };
}

function AuditLogsPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';

  const [actionInput, setActionInput] = useState('');
  const [targetIdInput, setTargetIdInput] = useState('');
  const [targetIdError, setTargetIdError] = useState('');
  const [actorInput, setActorInput] = useState('');
  const [actorError, setActorError] = useState('');
  const [fromDateInput, setFromDateInput] = useState('');
  const [toDateInput, setToDateInput] = useState('');
  const [dateRangeError, setDateRangeError] = useState('');

  const [filters, setFilters] = useState(DEFAULT_FILTERS);
  const [auditLogs, setAuditLogs] = useState([]);
  const [pagination, setPagination] = useState({
    page: 1,
    limit: 20,
    total: 0,
    totalPages: 0,
  });
  const [expandedRows, setExpandedRows] = useState({});
  const [isLoading, setIsLoading] = useState(isAdmin);
  const [error, setError] = useState(null);

  const requestIdRef = useRef(0);
  const activeControllerRef = useRef(null);

  const fetchAuditLogs = useCallback(
    async (activeFilters) => {
      if (!isAdmin) {
        return;
      }

      if (activeControllerRef.current) {
        activeControllerRef.current.abort();
      }

      const controller = new AbortController();
      activeControllerRef.current = controller;
      const requestId = ++requestIdRef.current;

      setIsLoading(true);
      setError(null);

      try {
        const queryParams = buildAuditQueryParams(activeFilters);
        const response = await listAuditLogs(queryParams, {
          signal: controller.signal,
        });

        if (requestIdRef.current !== requestId || controller.signal.aborted) {
          return;
        }

        const nextLogs = Array.isArray(response?.data) ? response.data : [];
        const rawPagination = response?.pagination || {};
        const total = Math.max(0, Number(rawPagination.total) || 0);
        const totalPages = Math.max(0, Number(rawPagination.totalPages) || 0);
        const limit = Number(rawPagination.limit) || activeFilters.limit;
        const page =
          totalPages === 0
            ? 0
            : Math.max(1, Number(rawPagination.page) || activeFilters.page);

        setAuditLogs(nextLogs);
        setPagination({
          page,
          limit,
          total,
          totalPages,
        });
        setExpandedRows({});
        setError(null);
      } catch (err) {
        if (
          axios.isCancel(err) ||
          err?.code === 'ERR_CANCELED' ||
          requestIdRef.current !== requestId
        ) {
          return;
        }

        setAuditLogs([]);
        setPagination({
          page: 0,
          limit: activeFilters.limit,
          total: 0,
          totalPages: 0,
        });
        setExpandedRows({});
        setError(
          extractApiError(err, 'Unable to load audit logs. Please try again.')
        );
      } finally {
        if (requestIdRef.current === requestId) {
          setIsLoading(false);
        }
      }
    },
    [isAdmin]
  );

  useEffect(() => {
    if (!isAdmin) {
      return undefined;
    }

    const timer = setTimeout(() => {
      const normalized = actionInput.trim();
      setFilters((prev) => {
        if (prev.action === normalized) {
          return prev;
        }
        return {
          ...prev,
          action: normalized,
          page: 1,
        };
      });
    }, 350);

    return () => clearTimeout(timer);
  }, [actionInput, isAdmin]);

  useEffect(() => {
    if (!isAdmin) {
      if (activeControllerRef.current) {
        activeControllerRef.current.abort();
      }
      return undefined;
    }

    fetchAuditLogs(filters);

    return () => {
      if (activeControllerRef.current) {
        activeControllerRef.current.abort();
      }
    };
  }, [isAdmin, filters, fetchAuditLogs]);

  if (!isAdmin) {
    return (
      <DashboardLayout
        title="Audit Logs"
        subtitle="System-wide security and operational audit trail"
      >
        <section
          className="panel-card"
          aria-label="Audit logs access restriction"
        >
          <div className="empty-state restricted-state" role="alert">
            <ShieldAlert
              size={28}
              className="empty-icon"
              aria-hidden="true"
            />
            <p className="empty-title">Access restricted</p>
            <p className="empty-subtitle">
              Audit logs are restricted to administrator accounts. Your current
              role does not have permission to view this page.
            </p>
            <div className="empty-actions">
              <Link to="/dashboard" className="btn btn-primary btn-sm">
                Back to Dashboard
              </Link>
            </div>
          </div>
        </section>
      </DashboardLayout>
    );
  }

  function handleSelectFilterChange(key, value) {
    setFilters((prev) => {
      if (prev[key] === value) {
        return prev;
      }
      return {
        ...prev,
        [key]: value,
        page: 1,
      };
    });
  }

  function handleObjectIdFilterChange(field, rawValue, setInput, setFieldError) {
    setInput(rawValue);
    const trimmed = rawValue.trim();

    if (!trimmed) {
      setFieldError('');
      setFilters((prev) => {
        if (!prev[field]) {
          return prev;
        }
        return {
          ...prev,
          [field]: '',
          page: 1,
        };
      });
      return;
    }

    if (!OBJECT_ID_REGEX.test(trimmed)) {
      setFieldError(
        'Must be a valid 24-character hexadecimal ObjectId.'
      );
      return;
    }

    setFieldError('');
    setFilters((prev) => {
      if (prev[field] === trimmed) {
        return prev;
      }
      return {
        ...prev,
        [field]: trimmed,
        page: 1,
      };
    });
  }

  function handleDateChange(boundary, rawValue) {
    const nextFrom = boundary === 'from' ? rawValue : fromDateInput;
    const nextTo = boundary === 'to' ? rawValue : toDateInput;

    if (boundary === 'from') {
      setFromDateInput(rawValue);
    } else {
      setToDateInput(rawValue);
    }

    if (
      (nextFrom && !DATE_INPUT_REGEX.test(nextFrom)) ||
      (nextTo && !DATE_INPUT_REGEX.test(nextTo))
    ) {
      setDateRangeError('Enter a valid calendar date.');
      return;
    }

    if (nextFrom && nextTo && nextFrom > nextTo) {
      setDateRangeError('From date cannot be later than To date.');
      return;
    }

    setDateRangeError('');
    setFilters((prev) => {
      if (prev.fromDate === nextFrom && prev.toDate === nextTo) {
        return prev;
      }
      return {
        ...prev,
        fromDate: nextFrom,
        toDate: nextTo,
        page: 1,
      };
    });
  }

  function handlePageChange(nextPage) {
    const parsedPage = Number(nextPage);
    const totalPages = Math.max(0, Number(pagination.totalPages) || 0);
    if (
      !Number.isInteger(parsedPage) ||
      parsedPage < 1 ||
      totalPages === 0 ||
      parsedPage > totalPages ||
      parsedPage === filters.page
    ) {
      return;
    }

    setFilters((prev) => ({
      ...prev,
      page: parsedPage,
    }));
  }

  function handleResetFilters() {
    setActionInput('');
    setTargetIdInput('');
    setTargetIdError('');
    setActorInput('');
    setActorError('');
    setFromDateInput('');
    setToDateInput('');
    setDateRangeError('');
    setExpandedRows({});

    setFilters((prev) => ({
      ...DEFAULT_FILTERS,
      sortBy: prev.sortBy,
      sortOrder: prev.sortOrder,
      limit: prev.limit,
    }));
  }

  function handleRefresh() {
    fetchAuditLogs(filters);
  }

  function toggleRowExpanded(rowId) {
    setExpandedRows((prev) => ({
      ...prev,
      [rowId]: !prev[rowId],
    }));
  }

  const hasActiveFilters =
    Boolean(filters.action) ||
    Boolean(actionInput.trim()) ||
    filters.targetModel !== 'all' ||
    Boolean(filters.targetId) ||
    Boolean(targetIdInput.trim()) ||
    Boolean(filters.actor) ||
    Boolean(actorInput.trim()) ||
    filters.actorType !== 'all' ||
    filters.status !== 'all' ||
    Boolean(filters.fromDate) ||
    Boolean(fromDateInput) ||
    Boolean(filters.toDate) ||
    Boolean(toDateInput);

  const totalPages = Math.max(0, Number(pagination.totalPages) || 0);
  const totalItems = Math.max(0, Number(pagination.total) || 0);
  const currentPage =
    totalPages === 0
      ? 0
      : Math.min(totalPages, Math.max(1, Number(pagination.page) || filters.page));
  const effectiveLimit = pagination.limit || filters.limit;
  const rangeStart =
    totalItems === 0 || auditLogs.length === 0 || currentPage === 0
      ? 0
      : (currentPage - 1) * effectiveLimit + 1;
  const rangeEnd =
    rangeStart === 0
      ? 0
      : Math.min(totalItems, rangeStart + auditLogs.length - 1);

  return (
    <DashboardLayout
      title="Audit Logs"
      subtitle="Immutable administrative trail of authentication and resource operations"
      headerActions={
        <div className="services-header-actions">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={handleRefresh}
            disabled={isLoading}
            aria-label="Refresh audit logs"
          >
            <RefreshCw
              size={14}
              className={isLoading ? 'icon-spin' : ''}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>
        </div>
      }
    >
      <section className="panel-card" aria-label="Audit logs">
        <div className="services-controls">
          <div className="audit-filter-grid">
            <div className="control-group">
              <label htmlFor="audit-action-filter" className="control-label">
                Action
              </label>
              <input
                id="audit-action-filter"
                type="text"
                className="form-input form-input-compact"
                placeholder="e.g. SERVICE_CREATED"
                value={actionInput}
                onChange={(event) => setActionInput(event.target.value)}
                maxLength={100}
              />
            </div>

            <div className="control-group">
              <label
                htmlFor="audit-target-model-filter"
                className="control-label"
              >
                Target model
              </label>
              <select
                id="audit-target-model-filter"
                className="form-select"
                value={filters.targetModel}
                onChange={(event) =>
                  handleSelectFilterChange('targetModel', event.target.value)
                }
              >
                <option value="all">All models</option>
                {TARGET_MODELS.map((model) => (
                  <option key={model} value={model}>
                    {model}
                  </option>
                ))}
              </select>
            </div>

            <div className="control-group">
              <label htmlFor="audit-target-id-filter" className="control-label">
                Target ID
              </label>
              <input
                id="audit-target-id-filter"
                type="text"
                className={`form-input form-input-compact form-input-mono ${targetIdError ? 'form-input-error' : ''}`}
                placeholder="24-char ObjectId"
                value={targetIdInput}
                onChange={(event) =>
                  handleObjectIdFilterChange(
                    'targetId',
                    event.target.value,
                    setTargetIdInput,
                    setTargetIdError
                  )
                }
                aria-invalid={Boolean(targetIdError)}
                aria-describedby={
                  targetIdError ? 'audit-target-id-error' : undefined
                }
                maxLength={24}
              />
              {targetIdError && (
                <p id="audit-target-id-error" className="form-error">
                  {targetIdError}
                </p>
              )}
            </div>

            <div className="control-group">
              <label htmlFor="audit-actor-id-filter" className="control-label">
                Actor ID
              </label>
              <input
                id="audit-actor-id-filter"
                type="text"
                className={`form-input form-input-compact form-input-mono ${actorError ? 'form-input-error' : ''}`}
                placeholder="24-char ObjectId"
                value={actorInput}
                onChange={(event) =>
                  handleObjectIdFilterChange(
                    'actor',
                    event.target.value,
                    setActorInput,
                    setActorError
                  )
                }
                aria-invalid={Boolean(actorError)}
                aria-describedby={
                  actorError ? 'audit-actor-id-error' : undefined
                }
                maxLength={24}
              />
              {actorError && (
                <p id="audit-actor-id-error" className="form-error">
                  {actorError}
                </p>
              )}
            </div>

            <div className="control-group">
              <label htmlFor="audit-actor-type-filter" className="control-label">
                Actor type
              </label>
              <select
                id="audit-actor-type-filter"
                className="form-select"
                value={filters.actorType}
                onChange={(event) =>
                  handleSelectFilterChange('actorType', event.target.value)
                }
              >
                <option value="all">All actor types</option>
                {ACTOR_TYPES.map((actorType) => (
                  <option key={actorType} value={actorType}>
                    {AUDIT_LABELS[actorType] || actorType}
                  </option>
                ))}
              </select>
            </div>

            <div className="control-group">
              <label htmlFor="audit-status-filter" className="control-label">
                Status
              </label>
              <select
                id="audit-status-filter"
                className="form-select"
                value={filters.status}
                onChange={(event) =>
                  handleSelectFilterChange('status', event.target.value)
                }
              >
                <option value="all">All statuses</option>
                {AUDIT_STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {AUDIT_LABELS[status] || status}
                  </option>
                ))}
              </select>
            </div>

            <div className="control-group">
              <label htmlFor="audit-from-date-filter" className="control-label">
                From date (UTC)
              </label>
              <input
                id="audit-from-date-filter"
                type="date"
                className={`form-input form-input-compact ${dateRangeError ? 'form-input-error' : ''}`}
                value={fromDateInput}
                onChange={(event) =>
                  handleDateChange('from', event.target.value)
                }
                aria-invalid={Boolean(dateRangeError)}
                aria-describedby={
                  dateRangeError ? 'audit-date-range-error' : undefined
                }
              />
            </div>

            <div className="control-group">
              <label htmlFor="audit-to-date-filter" className="control-label">
                To date (UTC)
              </label>
              <input
                id="audit-to-date-filter"
                type="date"
                className={`form-input form-input-compact ${dateRangeError ? 'form-input-error' : ''}`}
                value={toDateInput}
                onChange={(event) => handleDateChange('to', event.target.value)}
                aria-invalid={Boolean(dateRangeError)}
                aria-describedby={
                  dateRangeError ? 'audit-date-range-error' : undefined
                }
              />
            </div>
          </div>

          {dateRangeError && (
            <p id="audit-date-range-error" className="form-error">
              {dateRangeError}
            </p>
          )}

          <div className="services-filter-row deployments-sort-row">
            <div className="control-group">
              <label htmlFor="audit-sort-by" className="control-label">
                Sort by
              </label>
              <select
                id="audit-sort-by"
                className="form-select"
                value={filters.sortBy}
                onChange={(event) =>
                  handleSelectFilterChange('sortBy', event.target.value)
                }
              >
                {SORT_BY_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="control-group">
              <label htmlFor="audit-sort-order" className="control-label">
                Order
              </label>
              <select
                id="audit-sort-order"
                className="form-select"
                value={filters.sortOrder}
                onChange={(event) =>
                  handleSelectFilterChange('sortOrder', event.target.value)
                }
              >
                <option value="desc">Descending</option>
                <option value="asc">Ascending</option>
              </select>
            </div>

            <div className="control-group">
              <label htmlFor="audit-limit" className="control-label">
                Per page
              </label>
              <select
                id="audit-limit"
                className="form-select"
                value={filters.limit}
                onChange={(event) =>
                  handleSelectFilterChange('limit', Number(event.target.value))
                }
              >
                {LIMIT_OPTIONS.map((size) => (
                  <option key={size} value={size}>
                    {size}
                  </option>
                ))}
              </select>
            </div>

            {hasActiveFilters && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={handleResetFilters}
              >
                Clear filters
              </button>
            )}
          </div>
        </div>

        <div className="sr-only" role="status" aria-live="polite">
          {isLoading
            ? 'Loading audit logs...'
            : error
              ? error.message
              : `Showing ${auditLogs.length} of ${totalItems} audit log entries.`}
        </div>

        {isLoading && (
          <div className="services-skeleton" aria-hidden="true">
            {[1, 2, 3, 4, 5].map((row) => (
              <div key={row} className="skeleton-line skeleton-line-table-row" />
            ))}
          </div>
        )}

        {!isLoading && error && (
          <div className="dashboard-error-card services-error-box" role="alert">
            <div className="dashboard-error-content">
              <AlertCircle
                size={22}
                className="dashboard-error-icon"
                aria-hidden="true"
              />
              <div>
                <h2 className="dashboard-error-title">
                  {error.isForbidden
                    ? 'Access restricted'
                    : 'Unable to load audit logs'}
                </h2>
                <p className="dashboard-error-message">
                  {error.isForbidden
                    ? 'Only administrators are authorized to view audit logs.'
                    : error.message}
                </p>
              </div>
            </div>
            {!error.isForbidden && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={handleRefresh}
              >
                Retry
              </button>
            )}
          </div>
        )}

        {!isLoading && !error && auditLogs.length === 0 && (
          <div className="empty-state">
            <ScrollText size={26} className="empty-icon" aria-hidden="true" />
            <p className="empty-title">
              {hasActiveFilters
                ? 'No audit logs match your filters'
                : 'No audit logs recorded yet'}
            </p>
            <p className="empty-subtitle">
              {hasActiveFilters
                ? 'Try adjusting or clearing your active audit log filters.'
                : 'Authentication, admin bootstrap, and resource events will appear here.'}
            </p>
            {hasActiveFilters && (
              <div className="empty-actions">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={handleResetFilters}
                >
                  Clear filters
                </button>
              </div>
            )}
          </div>
        )}

        {!isLoading && !error && auditLogs.length > 0 && (
          <>
            <div className="services-table-wrap">
              <table className="services-table">
                <thead>
                  <tr>
                    <th scope="col">Timestamp</th>
                    <th scope="col">Action</th>
                    <th scope="col">Actor</th>
                    <th scope="col">Actor Type</th>
                    <th scope="col">Target Model</th>
                    <th scope="col">Target ID</th>
                    <th scope="col">Status</th>
                    <th scope="col">IP Address</th>
                    <th scope="col">Metadata</th>
                  </tr>
                </thead>
                <tbody>
                  {auditLogs.map((entry, index) => {
                    const rowKey = entry.id || `audit-${index}`;
                    const isExpanded = Boolean(expandedRows[rowKey]);
                    const hasMeta = hasMetadataEntries(entry.metadata);
                    const detailId = `audit-meta-desktop-${rowKey}`;

                    return (
                      <Fragment key={rowKey}>
                        <tr>
                          <td className="service-date-cell">
                            <time dateTime={entry.createdAt}>
                              {formatDateTime(entry.createdAt)}
                            </time>
                          </td>
                          <td>
                            <span className="audit-action-code">
                              {entry.action || '—'}
                            </span>
                          </td>
                          <td>
                            <ActorDisplay actor={entry.actor} />
                          </td>
                          <td>
                            <ActorTypeBadge value={entry.actorType} />
                          </td>
                          <td>{entry.targetModel || '—'}</td>
                          <td>
                            {entry.targetId ? (
                              <span className="audit-mono-id">
                                {entry.targetId}
                              </span>
                            ) : (
                              <span className="audit-muted-value">—</span>
                            )}
                          </td>
                          <td>
                            <AuditStatusBadge value={entry.status} />
                          </td>
                          <td>
                            {entry.ipAddress ? (
                              <span className="audit-mono-id">
                                {entry.ipAddress}
                              </span>
                            ) : (
                              <span className="audit-muted-value">—</span>
                            )}
                          </td>
                          <td>
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm audit-meta-toggle-btn"
                              aria-expanded={isExpanded}
                              aria-controls={detailId}
                              onClick={() => toggleRowExpanded(rowKey)}
                            >
                              <span>
                                {isExpanded
                                  ? 'Hide'
                                  : hasMeta
                                    ? 'Inspect'
                                    : 'Empty'}
                              </span>
                              {isExpanded ? (
                                <ChevronUp size={14} aria-hidden="true" />
                              ) : (
                                <ChevronDown size={14} aria-hidden="true" />
                              )}
                            </button>
                          </td>
                        </tr>
                        {isExpanded && (
                          <tr className="audit-metadata-row">
                            <td colSpan={9}>
                              <MetadataDetailPanel id={detailId} entry={entry} />
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <ul className="services-mobile-list" aria-label="Audit logs list">
              {auditLogs.map((entry, index) => {
                const rowKey = entry.id || `audit-mobile-${index}`;
                const isExpanded = Boolean(expandedRows[rowKey]);
                const hasMeta = hasMetadataEntries(entry.metadata);
                const detailId = `audit-meta-mobile-${rowKey}`;

                return (
                  <li key={rowKey} className="service-mobile-card">
                    <div className="service-mobile-top">
                      <span className="audit-action-code">
                        {entry.action || '—'}
                      </span>
                      <div className="activity-badges">
                        <ActorTypeBadge value={entry.actorType} />
                        <AuditStatusBadge value={entry.status} />
                      </div>
                    </div>

                    <div className="audit-mobile-details">
                      <div className="audit-mobile-detail-row">
                        <span className="audit-mobile-label">Timestamp:</span>
                        <time
                          dateTime={entry.createdAt}
                          className="audit-mobile-value"
                        >
                          {formatDateTime(entry.createdAt)}
                        </time>
                      </div>
                      <div className="audit-mobile-detail-row">
                        <span className="audit-mobile-label">Actor:</span>
                        <div className="audit-mobile-value">
                          <ActorDisplay actor={entry.actor} />
                        </div>
                      </div>
                      <div className="audit-mobile-detail-row">
                        <span className="audit-mobile-label">Target:</span>
                        <span className="audit-mobile-value">
                          {entry.targetModel || '—'}
                          {entry.targetId ? (
                            <>
                              {' · '}
                              <span className="audit-mono-id">
                                {entry.targetId}
                              </span>
                            </>
                          ) : null}
                        </span>
                      </div>
                      <div className="audit-mobile-detail-row">
                        <span className="audit-mobile-label">IP Address:</span>
                        <span className="audit-mobile-value">
                          {entry.ipAddress ? (
                            <span className="audit-mono-id">
                              {entry.ipAddress}
                            </span>
                          ) : (
                            '—'
                          )}
                        </span>
                      </div>
                    </div>

                    <div className="audit-mobile-actions">
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm audit-meta-toggle-btn"
                        aria-expanded={isExpanded}
                        aria-controls={detailId}
                        onClick={() => toggleRowExpanded(rowKey)}
                      >
                        <span>
                          {isExpanded
                            ? 'Hide metadata'
                            : hasMeta
                              ? 'Inspect metadata'
                              : 'Metadata empty'}
                        </span>
                        {isExpanded ? (
                          <ChevronUp size={14} aria-hidden="true" />
                        ) : (
                          <ChevronDown size={14} aria-hidden="true" />
                        )}
                      </button>
                    </div>

                    {isExpanded && (
                      <div className="audit-mobile-meta-wrap">
                        <MetadataDetailPanel id={detailId} entry={entry} />
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>

            <div className="pagination-bar" aria-label="Pagination">
              <span className="pagination-summary">
                Showing {rangeStart}–{rangeEnd} of {totalItems}{' '}
                {totalItems === 1 ? 'entry' : 'entries'}
              </span>

              <div className="pagination-controls">
                <span className="pagination-page-indicator">
                  Page {currentPage} of {totalPages}
                </span>

                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => handlePageChange(currentPage - 1)}
                  disabled={isLoading || totalPages === 0 || currentPage <= 1}
                >
                  <ChevronLeft size={15} aria-hidden="true" />
                  <span>Previous</span>
                </button>

                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => handlePageChange(currentPage + 1)}
                  disabled={
                    isLoading || totalPages === 0 || currentPage >= totalPages
                  }
                >
                  <span>Next</span>
                  <ChevronRight size={15} aria-hidden="true" />
                </button>
              </div>
            </div>
          </>
        )}
      </section>
    </DashboardLayout>
  );
}

export default AuditLogsPage;
