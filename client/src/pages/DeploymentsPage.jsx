import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import axios from 'axios';
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  GitCommit,
  Plus,
  RefreshCw,
  Rocket,
  X,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import DeploymentFormModal from '../components/DeploymentFormModal';
import StatusBadge from '../components/StatusBadge';
import { useAuth } from '../hooks/useAuth';
import DashboardLayout from '../layouts/DashboardLayout';
import { listDeployments } from '../services/deploymentService';
import { listServices } from '../services/serviceService';
import { extractApiError } from '../utils/apiHelpers';
import { DEPLOYMENT_STATUSES, ENVIRONMENTS } from '../utils/constants';
import {
  formatDateTime,
  formatLabel,
  formatOwnerDisplay,
  formatShortSha,
  resolveServiceName,
} from '../utils/formatters';

const OBJECT_ID_REGEX = /^[a-fA-F0-9]{24}$/;

const DEFAULT_FILTERS = Object.freeze({
  page: 1,
  limit: 10,
  service: 'all',
  environment: 'all',
  status: 'all',
  initiatedBy: '',
  sortBy: 'createdAt',
  sortOrder: 'desc',
});

const SORT_BY_OPTIONS = [
  { value: 'createdAt', label: 'Created date' },
  { value: 'updatedAt', label: 'Last updated' },
  { value: 'startedAt', label: 'Started time' },
  { value: 'finishedAt', label: 'Finished time' },
  { value: 'status', label: 'Status' },
  { value: 'environment', label: 'Environment' },
  { value: 'version', label: 'Version' },
];

const LIMIT_OPTIONS = [10, 25, 50];

function DeploymentsPage() {
  const { user } = useAuth();
  const isDeveloper = user?.role === 'developer';
  const canCreateDeployment =
    user?.role === 'admin' || user?.role === 'developer';

  const [servicesList, setServicesList] = useState([]);
  const [servicesLoaded, setServicesLoaded] = useState(false);
  const [servicesLoading, setServicesLoading] = useState(true);
  const [servicesError, setServicesError] = useState(null);

  const [initiatedByInput, setInitiatedByInput] = useState('');
  const [initiatedByError, setInitiatedByError] = useState('');

  const [filters, setFilters] = useState(DEFAULT_FILTERS);
  const [deployments, setDeployments] = useState([]);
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
        extractApiError(err, 'Unable to load eligible active services.')
      );
    } finally {
      if (!controller.signal.aborted) {
        setServicesLoading(false);
      }
    }
  }, []);

  const fetchDeployments = useCallback(async (activeFilters) => {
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
        service:
          activeFilters.service === 'all' ? undefined : activeFilters.service,
        environment:
          activeFilters.environment === 'all'
            ? undefined
            : activeFilters.environment,
        status:
          activeFilters.status === 'all' ? undefined : activeFilters.status,
        initiatedBy: activeFilters.initiatedBy || undefined,
        sortBy: activeFilters.sortBy,
        sortOrder: activeFilters.sortOrder,
      };

      const response = await listDeployments(queryParams, {
        signal: controller.signal,
      });

      if (requestIdRef.current !== requestId || controller.signal.aborted) {
        return;
      }

      setDeployments(Array.isArray(response?.data) ? response.data : []);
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

      setDeployments([]);
      setError(
        extractApiError(err, 'Unable to load deployments. Please try again.')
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
    fetchDeployments(filters);
    return () => {
      if (activeControllerRef.current) {
        activeControllerRef.current.abort();
      }
    };
  }, [filters, fetchDeployments]);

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

  function handleInitiatedByChange(rawValue) {
    setInitiatedByInput(rawValue);
    const trimmed = rawValue.trim();

    if (!trimmed) {
      setInitiatedByError('');
      setFilters((prev) => {
        if (!prev.initiatedBy) {
          return prev;
        }
        return {
          ...prev,
          initiatedBy: '',
          page: 1,
        };
      });
      return;
    }

    if (!OBJECT_ID_REGEX.test(trimmed)) {
      setInitiatedByError(
        'User ID must be a valid 24-character hexadecimal ObjectId.'
      );
      return;
    }

    setInitiatedByError('');
    setFilters((prev) => {
      if (prev.initiatedBy === trimmed) {
        return prev;
      }
      return {
        ...prev,
        initiatedBy: trimmed,
        page: 1,
      };
    });
  }

  function handleToggleMyDeployments() {
    if (!user?.id) {
      return;
    }
    const isFilteringMine = filters.initiatedBy === String(user.id);
    if (isFilteringMine) {
      handleInitiatedByChange('');
    } else {
      handleInitiatedByChange(String(user.id));
    }
  }

  function handlePageChange(nextPage) {
    setFilters((prev) => ({
      ...prev,
      page: nextPage,
    }));
  }

  function handleResetFilters() {
    setInitiatedByInput('');
    setInitiatedByError('');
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
    fetchDeployments(filters);
  }

  function handleOpenCreate() {
    if (!canCreateDeployment) {
      return;
    }
    setSuccessMessage('');
    setIsCreateModalOpen(true);
    if (!servicesLoaded && !servicesLoading) {
      loadServicesCatalog();
    }
  }

  const hasActiveFilters =
    filters.service !== 'all' ||
    filters.environment !== 'all' ||
    filters.status !== 'all' ||
    Boolean(filters.initiatedBy) ||
    Boolean(initiatedByInput.trim());

  const currentPage = pagination.page || filters.page;
  const totalPages = pagination.pages || 0;
  const totalItems = pagination.total || 0;
  const rangeStart =
    totalItems === 0 || deployments.length === 0
      ? 0
      : (currentPage - 1) * (pagination.limit || filters.limit) + 1;
  const rangeEnd =
    rangeStart === 0
      ? 0
      : Math.min(totalItems, rangeStart + deployments.length - 1);

  const isDeveloperWithoutServices =
    isDeveloper && servicesLoaded && filterableServices.length === 0;

  return (
    <DashboardLayout
      title="Deployments"
      subtitle="Release tracking across services and environments"
      headerActions={
        <div className="services-header-actions">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={handleRetry}
            disabled={isLoading}
            aria-label="Refresh deployments list"
          >
            <RefreshCw
              size={14}
              className={isLoading ? 'icon-spin' : ''}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>

          {canCreateDeployment && (
            <button
              ref={createBtnRef}
              type="button"
              className="btn btn-primary btn-sm"
              onClick={handleOpenCreate}
            >
              <Plus size={15} aria-hidden="true" />
              <span>Create Deployment</span>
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
            Showing deployments only for services owned by your account.
          </span>
        </div>
      )}

      <section
        ref={listSectionRef}
        tabIndex={-1}
        className="panel-card panel-card-focusable"
        aria-label="Deployments list"
      >
        <div className="services-controls">
          <div className="deployments-filter-grid">
            <div className="control-group">
              <label htmlFor="deployments-service-filter" className="control-label">
                Service
              </label>
              <select
                id="deployments-service-filter"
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
              <label htmlFor="deployments-env-filter" className="control-label">
                Environment
              </label>
              <select
                id="deployments-env-filter"
                className="form-select"
                value={filters.environment}
                onChange={(event) =>
                  handleFilterChange('environment', event.target.value)
                }
              >
                <option value="all">All environments</option>
                {ENVIRONMENTS.map((env) => (
                  <option key={env} value={env}>
                    {formatLabel(env)}
                  </option>
                ))}
              </select>
            </div>

            <div className="control-group">
              <label
                htmlFor="deployments-status-filter"
                className="control-label"
              >
                Status
              </label>
              <select
                id="deployments-status-filter"
                className="form-select"
                value={filters.status}
                onChange={(event) =>
                  handleFilterChange('status', event.target.value)
                }
              >
                <option value="all">All statuses</option>
                {DEPLOYMENT_STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {formatLabel(status)}
                  </option>
                ))}
              </select>
            </div>

            <div className="control-group control-group-initiator">
              <div className="control-label-row">
                <label
                  htmlFor="deployments-initiator-filter"
                  className="control-label"
                >
                  Initiated By (User ID)
                </label>
                {user?.id && (
                  <button
                    type="button"
                    className="inline-filter-link"
                    onClick={handleToggleMyDeployments}
                  >
                    {filters.initiatedBy === String(user.id)
                      ? 'Clear mine'
                      : 'Mine only'}
                  </button>
                )}
              </div>
              <input
                id="deployments-initiator-filter"
                type="text"
                className={`form-input form-input-compact form-input-mono ${initiatedByError ? 'form-input-error' : ''}`}
                placeholder="24-char ObjectId"
                value={initiatedByInput}
                onChange={(event) => handleInitiatedByChange(event.target.value)}
                aria-invalid={Boolean(initiatedByError)}
                aria-describedby={
                  initiatedByError ? 'deployments-initiator-error' : undefined
                }
                maxLength={24}
              />
              {initiatedByError && (
                <p id="deployments-initiator-error" className="form-error">
                  {initiatedByError}
                </p>
              )}
            </div>
          </div>

          <div className="services-filter-row deployments-sort-row">
            <div className="control-group">
              <label htmlFor="deployments-sort-by" className="control-label">
                Sort by
              </label>
              <select
                id="deployments-sort-by"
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
              <label htmlFor="deployments-sort-order" className="control-label">
                Order
              </label>
              <select
                id="deployments-sort-order"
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
              <label htmlFor="deployments-limit" className="control-label">
                Per page
              </label>
              <select
                id="deployments-limit"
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
            ? 'Loading deployments...'
            : error
              ? error.message
              : `Showing ${deployments.length} of ${totalItems} deployments.`}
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
                  Unable to load deployments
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

        {!isLoading && !error && deployments.length === 0 && (
          <div className="empty-state">
            <Rocket size={26} className="empty-icon" aria-hidden="true" />
            <p className="empty-title">
              {hasActiveFilters
                ? 'No deployments match your filters'
                : isDeveloperWithoutServices
                  ? 'No owned services to display deployments for'
                  : 'No deployments recorded yet'}
            </p>
            <p className="empty-subtitle">
              {hasActiveFilters
                ? 'Try changing or clearing the selected service, environment, status, or initiator filter.'
                : isDeveloperWithoutServices
                  ? 'Deployments appear here once you own services and releases are created.'
                  : 'Deployments triggered for active services will appear here.'}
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

        {!isLoading && !error && deployments.length > 0 && (
          <>
            <div className="services-table-wrap">
              <table className="services-table">
                <thead>
                  <tr>
                    <th scope="col">Version</th>
                    <th scope="col">Service</th>
                    <th scope="col">Environment</th>
                    <th scope="col">Status</th>
                    <th scope="col">Commit / Branch</th>
                    <th scope="col">Initiated By</th>
                    <th scope="col">Created</th>
                  </tr>
                </thead>
                <tbody>
                  {deployments.map((deployment) => {
                    const resolvedSvc =
                      servicesMap[String(deployment.service)] || null;
                    const serviceName = resolveServiceName(
                      deployment.service,
                      servicesMap
                    );
                    const isSelfInitiated =
                      user?.id &&
                      String(deployment.initiatedBy) === String(user.id);
                    const initiatorLabel = formatOwnerDisplay(
                      deployment.initiatedBy,
                      user?.id
                    );

                    return (
                      <tr key={deployment.id}>
                        <td>
                          <Link
                            to={`/deployments/${deployment.id}`}
                            className="service-name-link"
                          >
                            {deployment.version}
                          </Link>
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
                          <StatusBadge value={deployment.environment} />
                        </td>
                        <td>
                          <StatusBadge value={deployment.status} />
                        </td>
                        <td>
                          <div className="deployment-commit-cell">
                            <span className="activity-code">
                              <GitCommit size={13} aria-hidden="true" />
                              <span>
                                {formatShortSha(deployment.commitSha)}
                              </span>
                            </span>
                            <span className="activity-branch">
                              {deployment.branch || 'main'}
                            </span>
                          </div>
                        </td>
                        <td>
                          <span
                            className={`owner-tag ${isSelfInitiated ? 'owner-tag-self' : ''}`}
                          >
                            {initiatorLabel}
                          </span>
                        </td>
                        <td className="service-date-cell">
                          <time dateTime={deployment.createdAt}>
                            {formatDateTime(deployment.createdAt)}
                          </time>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <ul className="services-mobile-list" aria-label="Deployments list">
              {deployments.map((deployment) => {
                const resolvedSvc =
                  servicesMap[String(deployment.service)] || null;
                const serviceName = resolveServiceName(
                  deployment.service,
                  servicesMap
                );
                const isSelfInitiated =
                  user?.id &&
                  String(deployment.initiatedBy) === String(user.id);
                const initiatorLabel = formatOwnerDisplay(
                  deployment.initiatedBy,
                  user?.id
                );

                return (
                  <li key={deployment.id} className="service-mobile-card">
                    <div className="service-mobile-top">
                      <Link
                        to={`/deployments/${deployment.id}`}
                        className="service-name-link"
                      >
                        {deployment.version}
                      </Link>
                      <div className="activity-badges">
                        <StatusBadge value={deployment.environment} />
                        <StatusBadge value={deployment.status} />
                      </div>
                    </div>

                    <div className="deployment-mobile-service">
                      <strong>{serviceName}</strong>
                      {resolvedSvc && !resolvedSvc.isActive && (
                        <span className="service-inactive-note">Inactive</span>
                      )}
                    </div>

                    <div className="service-mobile-meta">
                      <span className="activity-code">
                        <GitCommit size={13} aria-hidden="true" />
                        <span>{formatShortSha(deployment.commitSha)}</span>
                      </span>
                      <span>·</span>
                      <span>{deployment.branch || 'main'}</span>
                      <span>·</span>
                      <span>
                        By{' '}
                        <strong
                          className={
                            isSelfInitiated ? 'owner-text-self' : undefined
                          }
                        >
                          {initiatorLabel}
                        </strong>
                      </span>
                      <span>·</span>
                      <time dateTime={deployment.createdAt}>
                        {formatDateTime(deployment.createdAt)}
                      </time>
                    </div>
                  </li>
                );
              })}
            </ul>

            <div className="pagination-bar" aria-label="Pagination">
              <span className="pagination-summary">
                Showing {rangeStart}–{rangeEnd} of {totalItems}{' '}
                {totalItems === 1 ? 'deployment' : 'deployments'}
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

      {canCreateDeployment && (
        <DeploymentFormModal
          isOpen={isCreateModalOpen}
          onClose={() => setIsCreateModalOpen(false)}
          onSuccess={(createdDeployment) => {
            setIsCreateModalOpen(false);
            setSuccessMessage(
              createdDeployment?.version
                ? `Deployment "${createdDeployment.version}" created in ${formatLabel(createdDeployment.environment)} with status Pending.`
                : 'Deployment created with status Pending.'
            );
            if (filters.page !== 1) {
              setFilters((prev) => ({
                ...prev,
                page: 1,
              }));
            } else {
              fetchDeployments(filters);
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

export default DeploymentsPage;
