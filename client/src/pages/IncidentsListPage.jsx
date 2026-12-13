import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import axios from 'axios';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Plus,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import IncidentFormModal from '../components/incidents/IncidentFormModal';
import StatusBadge from '../components/StatusBadge';
import { useAuth } from '../hooks/useAuth';
import DashboardLayout from '../layouts/DashboardLayout';
import { listIncidents } from '../services/incidentService';
import { listServices } from '../services/serviceService';
import { extractApiError } from '../utils/apiHelpers';
import { INCIDENT_SEVERITIES, INCIDENT_STATUSES } from '../utils/constants';
import {
  formatDateTime,
  formatLabel,
  formatOwnerDisplay,
  resolveServiceName,
} from '../utils/formatters';

const OBJECT_ID_REGEX = /^[a-fA-F0-9]{24}$/;
const SEARCH_DEBOUNCE_MS = 350;

const DEFAULT_FILTERS = Object.freeze({
  page: 1,
  limit: 10,
  search: '',
  service: 'all',
  severity: 'all',
  status: 'all',
  assignedTo: '',
  reportedBy: '',
  sortBy: 'createdAt',
  sortOrder: 'desc',
});

const SORT_BY_OPTIONS = [
  { value: 'createdAt', label: 'Created date' },
  { value: 'startedAt', label: 'Started time' },
  { value: 'updatedAt', label: 'Last updated' },
  { value: 'resolvedAt', label: 'Resolved time' },
  { value: 'severity', label: 'Severity' },
  { value: 'status', label: 'Status' },
  { value: 'title', label: 'Title' },
];

const LIMIT_OPTIONS = [10, 25, 50];

function IncidentsListPage() {
  const { user } = useAuth();
  const isDeveloper = user?.role === 'developer';
  const canCreateIncident =
    user?.role === 'admin' || user?.role === 'developer';
  const canFilterAssignedToMine = isDeveloper && Boolean(user?.id);
  const canFilterReportedByMine = canCreateIncident && Boolean(user?.id);

  const [servicesList, setServicesList] = useState([]);
  const [servicesLoaded, setServicesLoaded] = useState(false);
  const [servicesLoading, setServicesLoading] = useState(true);
  const [servicesError, setServicesError] = useState(null);

  const [searchInput, setSearchInput] = useState('');
  const [assignedToInput, setAssignedToInput] = useState('');
  const [assignedToError, setAssignedToError] = useState('');
  const [reportedByInput, setReportedByInput] = useState('');
  const [reportedByError, setReportedByError] = useState('');

  const [filters, setFilters] = useState(DEFAULT_FILTERS);
  const [incidents, setIncidents] = useState([]);
  const [pagination, setPagination] = useState({
    total: 0,
    page: 1,
    limit: 10,
    pages: 0,
  });
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState(null);
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [successMessage, setSuccessMessage] = useState('');

  const requestIdRef = useRef(0);
  const activeControllerRef = useRef(null);
  const catalogControllerRef = useRef(null);
  const createBtnRef = useRef(null);
  const listSectionRef = useRef(null);

  const loadServicesCatalog = useCallback(async () => {
    if (catalogControllerRef.current) {
      catalogControllerRef.current.abort();
    }

    const controller = new AbortController();
    catalogControllerRef.current = controller;
    setServicesLoading(true);
    setServicesError(null);

    try {
      const firstPage = await listServices(
        { page: 1, limit: 100, sortBy: 'name', sortOrder: 'asc' },
        { signal: controller.signal }
      );
      const allServices = [...(firstPage?.data || [])];
      const totalPages = firstPage?.pagination?.pages || 1;

      if (totalPages > 1) {
        const pageRequests = [];
        for (let page = 2; page <= totalPages; page += 1) {
          pageRequests.push(
            listServices(
              { page, limit: 100, sortBy: 'name', sortOrder: 'asc' },
              { signal: controller.signal }
            )
          );
        }
        const remainingPages = await Promise.all(pageRequests);
        for (const pageResult of remainingPages) {
          if (Array.isArray(pageResult?.data)) {
            allServices.push(...pageResult.data);
          }
        }
      }

      if (controller.signal.aborted) {
        return;
      }

      setServicesList(allServices);
      setServicesLoaded(true);
      setServicesError(null);
    } catch (err) {
      if (axios.isCancel(err) || err?.code === 'ERR_CANCELED') {
        return;
      }
      setServicesError(
        extractApiError(err, 'Unable to load services for incident filtering.')
      );
    } finally {
      if (!controller.signal.aborted) {
        setServicesLoading(false);
      }
    }
  }, []);

  const fetchIncidents = useCallback(async (activeFilters) => {
    if (activeControllerRef.current) {
      activeControllerRef.current.abort();
    }

    const controller = new AbortController();
    activeControllerRef.current = controller;
    const requestId = ++requestIdRef.current;

    setIsLoading(true);
    setError(null);

    try {
      const queryParams = {
        page: activeFilters.page,
        limit: activeFilters.limit,
        search: activeFilters.search || undefined,
        service:
          activeFilters.service === 'all' ? undefined : activeFilters.service,
        severity:
          activeFilters.severity === 'all' ? undefined : activeFilters.severity,
        status:
          activeFilters.status === 'all' ? undefined : activeFilters.status,
        assignedTo: activeFilters.assignedTo || undefined,
        reportedBy: activeFilters.reportedBy || undefined,
        sortBy: activeFilters.sortBy,
        sortOrder: activeFilters.sortOrder,
      };

      const response = await listIncidents(queryParams, {
        signal: controller.signal,
      });

      if (requestIdRef.current !== requestId || controller.signal.aborted) {
        return;
      }

      setIncidents(Array.isArray(response?.data) ? response.data : []);
      setPagination(
        response?.pagination || {
          total: 0,
          page: activeFilters.page,
          limit: activeFilters.limit,
          pages: 0,
        }
      );
      setError(null);
    } catch (err) {
      if (
        axios.isCancel(err) ||
        err?.code === 'ERR_CANCELED' ||
        requestIdRef.current !== requestId
      ) {
        return;
      }

      setIncidents([]);
      setError(
        extractApiError(err, 'Unable to load incidents. Please try again.')
      );
    } finally {
      if (requestIdRef.current === requestId) {
        setIsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    loadServicesCatalog();
    return () => {
      if (catalogControllerRef.current) {
        catalogControllerRef.current.abort();
      }
    };
  }, [loadServicesCatalog]);

  useEffect(() => {
    const trimmed = searchInput.trim();
    const timer = window.setTimeout(() => {
      setFilters((prev) => {
        if (prev.search === trimmed) {
          return prev;
        }
        return {
          ...prev,
          search: trimmed,
          page: 1,
        };
      });
    }, SEARCH_DEBOUNCE_MS);

    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    fetchIncidents(filters);
    return () => {
      if (activeControllerRef.current) {
        activeControllerRef.current.abort();
      }
    };
  }, [filters, fetchIncidents]);

  const servicesMap = useMemo(() => {
    const map = {};
    for (const svc of servicesList) {
      if (svc?.id) {
        map[String(svc.id)] = svc;
      }
    }
    return map;
  }, [servicesList]);

  const filterableServices = useMemo(() => {
    if (!isDeveloper) {
      return servicesList;
    }
    if (!user?.id) {
      return [];
    }
    return servicesList.filter(
      (svc) => String(svc.owner) === String(user.id)
    );
  }, [servicesList, isDeveloper, user?.id]);

  function handleFilterChange(key, value) {
    setFilters((prev) => ({
      ...prev,
      [key]: value,
      page: 1,
    }));
  }

  function handleObjectIdFilterChange({
    rawValue,
    filterKey,
    setInput,
    setFieldError,
    label,
  }) {
    setInput(rawValue);
    const trimmed = rawValue.trim();

    if (!trimmed) {
      setFieldError('');
      setFilters((prev) => {
        if (!prev[filterKey]) {
          return prev;
        }
        return {
          ...prev,
          [filterKey]: '',
          page: 1,
        };
      });
      return;
    }

    if (!OBJECT_ID_REGEX.test(trimmed)) {
      setFieldError(
        `${label} must be a valid 24-character hexadecimal ObjectId.`
      );
      return;
    }

    setFieldError('');
    setFilters((prev) => {
      if (prev[filterKey] === trimmed) {
        return prev;
      }
      return {
        ...prev,
        [filterKey]: trimmed,
        page: 1,
      };
    });
  }

  function handleToggleMyFilter(filterKey, setInput, setFieldError, label) {
    if (!user?.id) {
      return;
    }
    const myId = String(user.id);
    const isFilteringMine = filters[filterKey] === myId;
    handleObjectIdFilterChange({
      rawValue: isFilteringMine ? '' : myId,
      filterKey,
      setInput,
      setFieldError,
      label,
    });
  }

  function handlePageChange(nextPage) {
    setFilters((prev) => ({
      ...prev,
      page: nextPage,
    }));
  }

  function handleResetFilters() {
    setSearchInput('');
    setAssignedToInput('');
    setAssignedToError('');
    setReportedByInput('');
    setReportedByError('');
    setFilters((prev) => ({
      ...DEFAULT_FILTERS,
      sortBy: prev.sortBy,
      sortOrder: prev.sortOrder,
      limit: prev.limit,
    }));
  }

  function handleRetry() {
    if (!servicesLoaded || servicesError) {
      loadServicesCatalog();
    }
    fetchIncidents(filters);
  }

  function handleOpenCreate() {
    if (!canCreateIncident) {
      return;
    }
    setSuccessMessage('');
    setIsCreateModalOpen(true);
    if (!servicesLoaded && !servicesLoading) {
      loadServicesCatalog();
    }
  }

  const hasActiveFilters =
    Boolean(filters.search) ||
    Boolean(searchInput.trim()) ||
    filters.service !== 'all' ||
    filters.severity !== 'all' ||
    filters.status !== 'all' ||
    Boolean(filters.assignedTo) ||
    Boolean(assignedToInput.trim()) ||
    Boolean(filters.reportedBy) ||
    Boolean(reportedByInput.trim());

  const currentPage = pagination.page || filters.page;
  const totalPages = pagination.pages || 0;
  const totalItems = pagination.total || 0;
  const rangeStart =
    totalItems === 0 || incidents.length === 0
      ? 0
      : (currentPage - 1) * (pagination.limit || filters.limit) + 1;
  const rangeEnd =
    rangeStart === 0
      ? 0
      : Math.min(totalItems, rangeStart + incidents.length - 1);

  const isDeveloperWithoutServices =
    isDeveloper && servicesLoaded && filterableServices.length === 0;

  return (
    <DashboardLayout
      title="Incidents"
      subtitle="Track active outages, investigations, and incident resolution across services"
      headerActions={
        <div className="services-header-actions">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={handleRetry}
            disabled={isLoading}
            aria-label="Refresh incidents list"
          >
            <RefreshCw
              size={14}
              className={isLoading ? 'icon-spin' : ''}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>

          {canCreateIncident && (
            <button
              ref={createBtnRef}
              type="button"
              className="btn btn-primary btn-sm"
              onClick={handleOpenCreate}
            >
              <Plus size={15} aria-hidden="true" />
              <span>Create Incident</span>
            </button>
          )}
        </div>
      }
    >
      {successMessage && (
        <div
          className="alert alert-success alert-dismissible"
          role="status"
          aria-live="polite"
        >
          <div className="alert-content">
            <CheckCircle2 size={18} aria-hidden="true" className="alert-icon" />
            <span>{successMessage}</span>
          </div>
          <button
            type="button"
            className="alert-close-btn"
            aria-label="Dismiss notification"
            onClick={() => setSuccessMessage('')}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      )}

      {isDeveloper && (
        <div className="deployments-scope-note" role="note">
          <span className="badge badge-neutral">Owned services</span>
          <span className="scope-text">
            Showing incidents only for services owned by your account.
          </span>
        </div>
      )}

      <section
        ref={listSectionRef}
        tabIndex={-1}
        className="panel-card panel-card-focusable"
        aria-label="Incidents list"
      >
        <div className="services-controls">
          <div className="services-search-wrap">
            <label htmlFor="incidents-search" className="sr-only">
              Search incidents by title or description
            </label>
            <Search
              size={16}
              className="services-search-icon"
              aria-hidden="true"
            />
            <input
              id="incidents-search"
              type="search"
              className="form-input services-search-input"
              placeholder="Search title or description..."
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              maxLength={100}
            />
          </div>

          <div className="incidents-filter-grid">
            <div className="control-group">
              <label htmlFor="incidents-service-filter" className="control-label">
                Service
              </label>
              <select
                id="incidents-service-filter"
                className="form-select"
                value={filters.service}
                onChange={(event) =>
                  handleFilterChange('service', event.target.value)
                }
              >
                <option value="all">
                  {isDeveloper ? 'All owned services' : 'All services'}
                </option>
                {filterableServices.map((svc) => (
                  <option key={svc.id} value={svc.id}>
                    {svc.name} ({formatLabel(svc.environment)})
                    {svc.isActive ? '' : ' [Inactive]'}
                  </option>
                ))}
              </select>
            </div>

            <div className="control-group">
              <label
                htmlFor="incidents-severity-filter"
                className="control-label"
              >
                Severity
              </label>
              <select
                id="incidents-severity-filter"
                className="form-select"
                value={filters.severity}
                onChange={(event) =>
                  handleFilterChange('severity', event.target.value)
                }
              >
                <option value="all">All severities</option>
                {INCIDENT_SEVERITIES.map((severity) => (
                  <option key={severity} value={severity}>
                    {formatLabel(severity)}
                  </option>
                ))}
              </select>
            </div>

            <div className="control-group">
              <label htmlFor="incidents-status-filter" className="control-label">
                Status
              </label>
              <select
                id="incidents-status-filter"
                className="form-select"
                value={filters.status}
                onChange={(event) =>
                  handleFilterChange('status', event.target.value)
                }
              >
                <option value="all">All statuses</option>
                {INCIDENT_STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {formatLabel(status)}
                  </option>
                ))}
              </select>
            </div>

            <div className="control-group control-group-initiator">
              <div className="control-label-row">
                <label
                  htmlFor="incidents-assigned-filter"
                  className="control-label"
                >
                  Assigned To (User ID)
                </label>
                {canFilterAssignedToMine && (
                  <button
                    type="button"
                    className="inline-filter-link"
                    onClick={() =>
                      handleToggleMyFilter(
                        'assignedTo',
                        setAssignedToInput,
                        setAssignedToError,
                        'Assigned user ID'
                      )
                    }
                  >
                    {filters.assignedTo === String(user.id)
                      ? 'Clear mine'
                      : 'Mine only'}
                  </button>
                )}
              </div>
              <input
                id="incidents-assigned-filter"
                type="text"
                className={`form-input form-input-compact form-input-mono ${assignedToError ? 'form-input-error' : ''}`}
                placeholder="24-char ObjectId"
                value={assignedToInput}
                onChange={(event) =>
                  handleObjectIdFilterChange({
                    rawValue: event.target.value,
                    filterKey: 'assignedTo',
                    setInput: setAssignedToInput,
                    setFieldError: setAssignedToError,
                    label: 'Assigned user ID',
                  })
                }
                aria-invalid={Boolean(assignedToError)}
                aria-describedby={
                  assignedToError ? 'incidents-assigned-error' : undefined
                }
                maxLength={24}
              />
              {assignedToError && (
                <p id="incidents-assigned-error" className="form-error">
                  {assignedToError}
                </p>
              )}
            </div>

            <div className="control-group control-group-initiator">
              <div className="control-label-row">
                <label
                  htmlFor="incidents-reporter-filter"
                  className="control-label"
                >
                  Reported By (User ID)
                </label>
                {canFilterReportedByMine && (
                  <button
                    type="button"
                    className="inline-filter-link"
                    onClick={() =>
                      handleToggleMyFilter(
                        'reportedBy',
                        setReportedByInput,
                        setReportedByError,
                        'Reporter user ID'
                      )
                    }
                  >
                    {filters.reportedBy === String(user.id)
                      ? 'Clear mine'
                      : 'Mine only'}
                  </button>
                )}
              </div>
              <input
                id="incidents-reporter-filter"
                type="text"
                className={`form-input form-input-compact form-input-mono ${reportedByError ? 'form-input-error' : ''}`}
                placeholder="24-char ObjectId"
                value={reportedByInput}
                onChange={(event) =>
                  handleObjectIdFilterChange({
                    rawValue: event.target.value,
                    filterKey: 'reportedBy',
                    setInput: setReportedByInput,
                    setFieldError: setReportedByError,
                    label: 'Reporter user ID',
                  })
                }
                aria-invalid={Boolean(reportedByError)}
                aria-describedby={
                  reportedByError ? 'incidents-reporter-error' : undefined
                }
                maxLength={24}
              />
              {reportedByError && (
                <p id="incidents-reporter-error" className="form-error">
                  {reportedByError}
                </p>
              )}
            </div>
          </div>

          <div className="services-filter-row deployments-sort-row">
            <div className="control-group">
              <label htmlFor="incidents-sort-by" className="control-label">
                Sort by
              </label>
              <select
                id="incidents-sort-by"
                className="form-select"
                value={filters.sortBy}
                onChange={(event) =>
                  handleFilterChange('sortBy', event.target.value)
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
              <label htmlFor="incidents-sort-order" className="control-label">
                Order
              </label>
              <select
                id="incidents-sort-order"
                className="form-select"
                value={filters.sortOrder}
                onChange={(event) =>
                  handleFilterChange('sortOrder', event.target.value)
                }
              >
                <option value="desc">Descending</option>
                <option value="asc">Ascending</option>
              </select>
            </div>

            <div className="control-group">
              <label htmlFor="incidents-limit" className="control-label">
                Per page
              </label>
              <select
                id="incidents-limit"
                className="form-select"
                value={filters.limit}
                onChange={(event) =>
                  handleFilterChange('limit', Number(event.target.value))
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
            ? 'Loading incidents...'
            : error
              ? error.message
              : `Showing ${incidents.length} of ${totalItems} incidents.`}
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
                  Unable to load incidents
                </h2>
                <p className="dashboard-error-message">{error.message}</p>
              </div>
            </div>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={handleRetry}
            >
              Retry
            </button>
          </div>
        )}

        {!isLoading && !error && incidents.length === 0 && (
          <div className="empty-state">
            <AlertTriangle size={26} className="empty-icon" aria-hidden="true" />
            <p className="empty-title">
              {hasActiveFilters
                ? 'No incidents match your filters'
                : isDeveloperWithoutServices
                  ? 'No owned services to display incidents for'
                  : 'No incidents recorded yet'}
            </p>
            <p className="empty-subtitle">
              {hasActiveFilters
                ? 'Try changing or clearing your search, service, severity, status, assignee, or reporter filters.'
                : isDeveloperWithoutServices
                  ? 'Incidents appear here once you own services and issues are reported.'
                  : 'Incidents reported for active services will appear here.'}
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

        {!isLoading && !error && incidents.length > 0 && (
          <>
            <div className="services-table-wrap">
              <table className="services-table">
                <thead>
                  <tr>
                    <th scope="col">Title</th>
                    <th scope="col">Severity</th>
                    <th scope="col">Status</th>
                    <th scope="col">Service</th>
                    <th scope="col">Assigned To</th>
                    <th scope="col">Reporter</th>
                    <th scope="col">Started / Created</th>
                  </tr>
                </thead>
                <tbody>
                  {incidents.map((incident) => {
                    const resolvedSvc =
                      servicesMap[String(incident.service)] || null;
                    const serviceName = servicesLoading
                      ? 'Loading service...'
                      : resolveServiceName(incident.service, servicesMap);

                    const isSelfAssigned = Boolean(
                      user?.id &&
                        incident.assignedTo &&
                        String(incident.assignedTo) === String(user.id)
                    );
                    const isSelfReported = Boolean(
                      user?.id &&
                        incident.reportedBy &&
                        String(incident.reportedBy) === String(user.id)
                    );

                    const timestampValue =
                      incident.startedAt || incident.createdAt;

                    return (
                      <tr key={incident.id}>
                        <td>
                          <div className="incident-title-cell">
                            <Link
                              to={`/incidents/${incident.id}`}
                              className="service-name-link"
                            >
                              {incident.title}
                            </Link>
                            {incident.deployment && (
                              <Link
                                to={`/deployments/${incident.deployment}`}
                                className="incident-deployment-pill"
                              >
                                Deployment linked
                              </Link>
                            )}
                          </div>
                        </td>
                        <td>
                          <StatusBadge value={incident.severity} />
                        </td>
                        <td>
                          <StatusBadge value={incident.status} />
                        </td>
                        <td>
                          <div className="deployment-service-cell">
                            <span>{serviceName}</span>
                            {resolvedSvc && !resolvedSvc.isActive && (
                              <span className="service-inactive-note">
                                Inactive
                              </span>
                            )}
                          </div>
                        </td>
                        <td>
                          {incident.assignedTo ? (
                            <span
                              className={`owner-tag ${isSelfAssigned ? 'owner-tag-self' : ''}`}
                            >
                              {formatOwnerDisplay(
                                incident.assignedTo,
                                user?.id
                              )}
                            </span>
                          ) : (
                            <span className="detail-empty-val">Unassigned</span>
                          )}
                        </td>
                        <td>
                          {incident.reportedBy ? (
                            <span
                              className={`owner-tag ${isSelfReported ? 'owner-tag-self' : ''}`}
                            >
                              {formatOwnerDisplay(
                                incident.reportedBy,
                                user?.id
                              )}
                            </span>
                          ) : (
                            <span className="detail-empty-val">Unknown</span>
                          )}
                        </td>
                        <td className="service-date-cell">
                          {timestampValue ? (
                            <time dateTime={timestampValue}>
                              {formatDateTime(timestampValue)}
                            </time>
                          ) : (
                            '—'
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <ul className="services-mobile-list" aria-label="Incidents list">
              {incidents.map((incident) => {
                const resolvedSvc =
                  servicesMap[String(incident.service)] || null;
                const serviceName = servicesLoading
                  ? 'Loading service...'
                  : resolveServiceName(incident.service, servicesMap);

                const isSelfAssigned = Boolean(
                  user?.id &&
                    incident.assignedTo &&
                    String(incident.assignedTo) === String(user.id)
                );
                const isSelfReported = Boolean(
                  user?.id &&
                    incident.reportedBy &&
                    String(incident.reportedBy) === String(user.id)
                );

                const timestampValue = incident.startedAt || incident.createdAt;

                return (
                  <li key={incident.id} className="service-mobile-card">
                    <div className="service-mobile-top">
                      <Link
                        to={`/incidents/${incident.id}`}
                        className="service-name-link"
                      >
                        {incident.title}
                      </Link>
                      <div className="activity-badges">
                        <StatusBadge value={incident.severity} />
                        <StatusBadge value={incident.status} />
                      </div>
                    </div>

                    <div className="deployment-mobile-service">
                      <strong>{serviceName}</strong>
                      {resolvedSvc && !resolvedSvc.isActive && (
                        <span className="service-inactive-note">Inactive</span>
                      )}
                      {incident.deployment && (
                        <Link
                          to={`/deployments/${incident.deployment}`}
                          className="incident-deployment-pill"
                        >
                          Deployment linked
                        </Link>
                      )}
                    </div>

                    <div className="service-mobile-meta">
                      <span>
                        Assigned:{' '}
                        {incident.assignedTo ? (
                          <strong
                            className={
                              isSelfAssigned ? 'owner-text-self' : undefined
                            }
                          >
                            {formatOwnerDisplay(incident.assignedTo, user?.id)}
                          </strong>
                        ) : (
                          'Unassigned'
                        )}
                      </span>
                      <span>·</span>
                      <span>
                        Reported:{' '}
                        {incident.reportedBy ? (
                          <strong
                            className={
                              isSelfReported ? 'owner-text-self' : undefined
                            }
                          >
                            {formatOwnerDisplay(incident.reportedBy, user?.id)}
                          </strong>
                        ) : (
                          'Unknown'
                        )}
                      </span>
                      <span>·</span>
                      {timestampValue ? (
                        <time dateTime={timestampValue}>
                          {formatDateTime(timestampValue)}
                        </time>
                      ) : (
                        <span>—</span>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>

            <div className="pagination-bar" aria-label="Pagination">
              <span className="pagination-summary">
                Showing {rangeStart}–{rangeEnd} of {totalItems}{' '}
                {totalItems === 1 ? 'incident' : 'incidents'}
              </span>

              <div className="pagination-controls">
                <span className="pagination-page-indicator">
                  Page {currentPage} of {Math.max(1, totalPages)}
                </span>

                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => handlePageChange(currentPage - 1)}
                  disabled={isLoading || currentPage <= 1}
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

      {canCreateIncident && (
        <IncidentFormModal
          isOpen={isCreateModalOpen}
          onClose={() => setIsCreateModalOpen(false)}
          onSuccess={(createdIncident) => {
            setIsCreateModalOpen(false);
            setSuccessMessage(
              createdIncident?.title
                ? `Incident "${createdIncident.title}" created with status Open.`
                : 'Incident created with status Open.'
            );
            if (filters.page !== 1) {
              setFilters((prev) => ({
                ...prev,
                page: 1,
              }));
            } else {
              fetchIncidents(filters);
            }
          }}
          currentUserRole={user?.role}
          currentUserId={user?.id}
          services={servicesList}
          servicesLoading={servicesLoading}
          servicesError={servicesError}
          onRetryServices={loadServicesCatalog}
          returnFocusRef={createBtnRef}
          fallbackFocusRef={listSectionRef}
        />
      )}
    </DashboardLayout>
  );
}

export default IncidentsListPage;
