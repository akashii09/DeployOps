import { useCallback, useEffect, useRef, useState } from 'react';
import axios from 'axios';
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Pencil,
  Plus,
  PowerOff,
  RefreshCw,
  Search,
  Server,
  X,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import DeactivateServiceModal from '../components/DeactivateServiceModal';
import ServiceFormModal from '../components/ServiceFormModal';
import StatusBadge from '../components/StatusBadge';
import { useAuth } from '../hooks/useAuth';
import DashboardLayout from '../layouts/DashboardLayout';
import { listServices } from '../services/serviceService';
import { extractApiError } from '../utils/apiHelpers';
import { ENVIRONMENTS } from '../utils/constants';
import {
  formatDateTime,
  formatLabel,
  formatOwnerDisplay,
  truncateText,
} from '../utils/formatters';

const DEFAULT_FILTERS = Object.freeze({
  page: 1,
  limit: 10,
  search: '',
  environment: 'all',
  isActive: 'all',
  sortBy: 'createdAt',
  sortOrder: 'desc',
});

const SORT_BY_OPTIONS = [
  { value: 'createdAt', label: 'Created date' },
  { value: 'updatedAt', label: 'Last updated' },
  { value: 'name', label: 'Service name' },
  { value: 'environment', label: 'Environment' },
];

const LIMIT_OPTIONS = [10, 25, 50];

function ServicesPage() {
  const { user } = useAuth();
  const canCreateService =
    user?.role === 'admin' || user?.role === 'developer';

  const [searchInput, setSearchInput] = useState('');
  const [filters, setFilters] = useState(DEFAULT_FILTERS);
  const [services, setServices] = useState([]);
  const [pagination, setPagination] = useState({
    total: 0,
    page: 1,
    limit: 10,
    pages: 0,
  });
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState(null);
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [editingService, setEditingService] = useState(null);
  const [deactivatingService, setDeactivatingService] = useState(null);
  const [successMessage, setSuccessMessage] = useState('');

  const requestIdRef = useRef(0);
  const activeControllerRef = useRef(null);
  const newServiceBtnRef = useRef(null);
  const editTriggerRef = useRef(null);
  const deactivateTriggerRef = useRef(null);
  const catalogSectionRef = useRef(null);

  const fetchServices = useCallback(async (activeFilters) => {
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
        search: activeFilters.search,
        environment:
          activeFilters.environment === 'all'
            ? undefined
            : activeFilters.environment,
        isActive:
          activeFilters.isActive === 'all' ? undefined : activeFilters.isActive,
        sortBy: activeFilters.sortBy,
        sortOrder: activeFilters.sortOrder,
      };

      const response = await listServices(queryParams, {
        signal: controller.signal,
      });

      if (requestIdRef.current !== requestId || controller.signal.aborted) {
        return;
      }

      setServices(Array.isArray(response?.data) ? response.data : []);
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

      setServices([]);
      setError(
        extractApiError(err, 'Unable to load services. Please try again.')
      );
    } finally {
      if (requestIdRef.current === requestId) {
        setIsLoading(false);
      }
    }
  }, []);

  // Debounce search text and reset to page 1 only when the normalized search changes.
  useEffect(() => {
    const trimmed = searchInput.trim();
    const timer = setTimeout(() => {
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
    }, 350);

    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    fetchServices(filters);
    return () => {
      if (activeControllerRef.current) {
        activeControllerRef.current.abort();
      }
    };
  }, [filters, fetchServices]);

  function handleFilterChange(key, value) {
    setFilters((prev) => ({
      ...prev,
      [key]: value,
      page: 1,
    }));
  }

  function handlePageChange(nextPage) {
    setFilters((prev) => ({
      ...prev,
      page: nextPage,
    }));
  }

  function handleResetFilters() {
    setSearchInput('');
    setFilters((prev) => ({
      ...DEFAULT_FILTERS,
      sortBy: prev.sortBy,
      sortOrder: prev.sortOrder,
      limit: prev.limit,
    }));
  }

  function canEditService(service) {
    if (!user || !service) {
      return false;
    }
    if (user.role === 'admin') {
      return true;
    }
    if (user.role === 'developer') {
      return Boolean(user.id && String(service.owner) === String(user.id));
    }
    return false;
  }

  function canDeactivateService(service) {
    return canEditService(service) && Boolean(service?.isActive);
  }

  function handleOpenEdit(service, triggerElement) {
    editTriggerRef.current = triggerElement;
    setSuccessMessage('');
    setEditingService(service);
  }

  function handleOpenDeactivate(service, triggerElement) {
    deactivateTriggerRef.current = triggerElement;
    setSuccessMessage('');
    setDeactivatingService(service);
  }

  const hasActiveFilters =
    Boolean(filters.search) ||
    filters.environment !== 'all' ||
    filters.isActive !== 'all';

  const currentPage = pagination.page || filters.page;
  const totalPages = pagination.pages || 0;
  const totalItems = pagination.total || 0;
  const rangeStart =
    totalItems === 0 || services.length === 0
      ? 0
      : (currentPage - 1) * (pagination.limit || filters.limit) + 1;
  const rangeEnd =
    rangeStart === 0
      ? 0
      : Math.min(totalItems, rangeStart + services.length - 1);

  return (
    <DashboardLayout
      title="Services"
      subtitle="Shared service catalog across all environments"
      headerActions={
        <div className="services-header-actions">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => fetchServices(filters)}
            disabled={isLoading}
            aria-label="Refresh services list"
          >
            <RefreshCw
              size={14}
              className={isLoading ? 'icon-spin' : ''}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>

          {canCreateService && (
            <button
              ref={newServiceBtnRef}
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => {
                setSuccessMessage('');
                setIsCreateModalOpen(true);
              }}
            >
              <Plus size={15} aria-hidden="true" />
              <span>New Service</span>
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

      <section
        ref={catalogSectionRef}
        tabIndex={-1}
        className="panel-card panel-card-focusable"
        aria-label="Services catalog"
      >
        <div className="services-controls">
          <div className="services-search-wrap">
            <label htmlFor="services-search" className="sr-only">
              Search services by name or description
            </label>
            <Search
              size={16}
              className="services-search-icon"
              aria-hidden="true"
            />
            <input
              id="services-search"
              type="search"
              className="form-input services-search-input"
              placeholder="Search name or description..."
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              maxLength={100}
            />
          </div>

          <div className="services-filter-row">
            <div className="control-group">
              <label htmlFor="services-env-filter" className="control-label">
                Environment
              </label>
              <select
                id="services-env-filter"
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
              <label htmlFor="services-status-filter" className="control-label">
                Status
              </label>
              <select
                id="services-status-filter"
                className="form-select"
                value={filters.isActive}
                onChange={(event) =>
                  handleFilterChange('isActive', event.target.value)
                }
              >
                <option value="all">All statuses</option>
                <option value="true">Active</option>
                <option value="false">Inactive</option>
              </select>
            </div>

            <div className="control-group">
              <label htmlFor="services-sort-by" className="control-label">
                Sort by
              </label>
              <select
                id="services-sort-by"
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
              <label htmlFor="services-sort-order" className="control-label">
                Order
              </label>
              <select
                id="services-sort-order"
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
              <label htmlFor="services-limit" className="control-label">
                Per page
              </label>
              <select
                id="services-limit"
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
          </div>
        </div>

        <div className="sr-only" role="status" aria-live="polite">
          {isLoading
            ? 'Loading services...'
            : error
              ? error.message
              : `Showing ${services.length} of ${totalItems} services.`}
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
                  Unable to load services
                </h2>
                <p className="dashboard-error-message">{error.message}</p>
              </div>
            </div>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => fetchServices(filters)}
            >
              Retry
            </button>
          </div>
        )}

        {!isLoading && !error && services.length === 0 && (
          <div className="empty-state">
            <Server size={26} className="empty-icon" aria-hidden="true" />
            <p className="empty-title">
              {hasActiveFilters
                ? 'No services match your filters'
                : 'No services registered yet'}
            </p>
            <p className="empty-subtitle">
              {hasActiveFilters
                ? 'Try adjusting your search term, environment, or status filter.'
                : 'Services created by Admins and Developers will appear in this shared catalog.'}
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

        {!isLoading && !error && services.length > 0 && (
          <>
            <div className="services-table-wrap">
              <table className="services-table">
                <thead>
                  <tr>
                    <th scope="col">Service</th>
                    <th scope="col">Environment</th>
                    <th scope="col">Status</th>
                    <th scope="col">Description</th>
                    <th scope="col">Owner</th>
                    <th scope="col">Last Updated</th>
                    {canCreateService && (
                      <th scope="col" className="services-actions-col">
                        Actions
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {services.map((service) => {
                    const isOwned =
                      user?.id && String(service.owner) === String(user.id);
                    const ownerLabel = formatOwnerDisplay(
                      service.owner,
                      user?.id
                    );
                    const editable = canEditService(service);
                    const deactivatable = canDeactivateService(service);

                    return (
                      <tr key={service.id}>
                        <td>
                          <Link
                            to={`/services/${service.id}`}
                            className="service-name-link"
                          >
                            {service.name}
                          </Link>
                        </td>
                        <td>
                          <StatusBadge value={service.environment} />
                        </td>
                        <td>
                          <StatusBadge
                            value={service.isActive ? 'active' : 'inactive'}
                          />
                        </td>
                        <td className="service-desc-cell">
                          <span title={service.description || undefined}>
                            {truncateText(service.description, 80)}
                          </span>
                        </td>
                        <td>
                          <span
                            className={`owner-tag ${isOwned ? 'owner-tag-self' : ''}`}
                          >
                            {ownerLabel}
                          </span>
                        </td>
                        <td className="service-date-cell">
                          <time dateTime={service.updatedAt}>
                            {formatDateTime(service.updatedAt)}
                          </time>
                        </td>
                        {canCreateService && (
                          <td className="services-actions-cell">
                            {editable ? (
                              <div className="services-actions-group">
                                <button
                                  type="button"
                                  className="btn btn-secondary btn-xs"
                                  onClick={(event) =>
                                    handleOpenEdit(service, event.currentTarget)
                                  }
                                  aria-label={`Edit ${service.name}`}
                                >
                                  <Pencil size={13} aria-hidden="true" />
                                  <span>Edit</span>
                                </button>
                                {deactivatable && (
                                  <button
                                    type="button"
                                    className="btn btn-danger-outline btn-xs"
                                    onClick={(event) =>
                                      handleOpenDeactivate(
                                        service,
                                        event.currentTarget
                                      )
                                    }
                                    aria-label={`Deactivate ${service.name}`}
                                  >
                                    <PowerOff size={13} aria-hidden="true" />
                                    <span>Deactivate</span>
                                  </button>
                                )}
                              </div>
                            ) : (
                              <span className="action-muted">View only</span>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <ul className="services-mobile-list" aria-label="Services list">
              {services.map((service) => {
                const isOwned =
                  user?.id && String(service.owner) === String(user.id);
                const ownerLabel = formatOwnerDisplay(service.owner, user?.id);
                const editable = canEditService(service);
                const deactivatable = canDeactivateService(service);

                return (
                  <li key={service.id} className="service-mobile-card">
                    <div className="service-mobile-top">
                      <Link
                        to={`/services/${service.id}`}
                        className="service-name-link"
                      >
                        {service.name}
                      </Link>
                      <div className="activity-badges">
                        <StatusBadge value={service.environment} />
                        <StatusBadge
                          value={service.isActive ? 'active' : 'inactive'}
                        />
                      </div>
                    </div>

                    <p className="service-mobile-desc">
                      {truncateText(service.description, 110)}
                    </p>

                    <div className="service-mobile-meta">
                      <span>
                        Owner:{' '}
                        <strong
                          className={isOwned ? 'owner-text-self' : undefined}
                        >
                          {ownerLabel}
                        </strong>
                      </span>
                      <span>·</span>
                      <span>
                        Updated{' '}
                        <time dateTime={service.updatedAt}>
                          {formatDateTime(service.updatedAt)}
                        </time>
                      </span>
                    </div>

                    {editable && (
                      <div className="service-mobile-actions">
                        <button
                          type="button"
                          className="btn btn-secondary btn-xs"
                          onClick={(event) =>
                            handleOpenEdit(service, event.currentTarget)
                          }
                          aria-label={`Edit ${service.name}`}
                        >
                          <Pencil size={13} aria-hidden="true" />
                          <span>Edit</span>
                        </button>
                        {deactivatable && (
                          <button
                            type="button"
                            className="btn btn-danger-outline btn-xs"
                            onClick={(event) =>
                              handleOpenDeactivate(service, event.currentTarget)
                            }
                            aria-label={`Deactivate ${service.name}`}
                          >
                            <PowerOff size={13} aria-hidden="true" />
                            <span>Deactivate</span>
                          </button>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>

            <div className="pagination-bar" aria-label="Pagination">
              <span className="pagination-summary">
                Showing {rangeStart}–{rangeEnd} of {totalItems}{' '}
                {totalItems === 1 ? 'service' : 'services'}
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

      {canCreateService && (
        <>
          <ServiceFormModal
            mode="create"
            isOpen={isCreateModalOpen}
            onClose={() => setIsCreateModalOpen(false)}
            onSuccess={(createdService) => {
              setIsCreateModalOpen(false);
              setSuccessMessage(
                createdService?.name
                  ? `Service "${createdService.name}" created successfully.`
                  : 'Service created successfully.'
              );
              fetchServices(filters);
            }}
            currentUserRole={user?.role}
            currentUserId={user?.id}
            returnFocusRef={newServiceBtnRef}
            fallbackFocusRef={catalogSectionRef}
          />

          <ServiceFormModal
            mode="edit"
            initialService={editingService}
            isOpen={Boolean(editingService)}
            onClose={() => setEditingService(null)}
            onSuccess={(updatedService) => {
              setEditingService(null);
              setSuccessMessage(
                updatedService?.name
                  ? `Service "${updatedService.name}" updated successfully.`
                  : 'Service updated successfully.'
              );
              fetchServices(filters);
            }}
            currentUserRole={user?.role}
            currentUserId={user?.id}
            returnFocusRef={editTriggerRef}
            fallbackFocusRef={catalogSectionRef}
          />

          <DeactivateServiceModal
            service={deactivatingService}
            isOpen={Boolean(deactivatingService)}
            onClose={() => setDeactivatingService(null)}
            onSuccess={(deactivatedService) => {
              setDeactivatingService(null);
              setSuccessMessage(
                deactivatedService?.name
                  ? `Service "${deactivatedService.name}" deactivated successfully.`
                  : 'Service deactivated successfully.'
              );
              fetchServices(filters);
            }}
            currentUserRole={user?.role}
            currentUserId={user?.id}
            returnFocusRef={deactivateTriggerRef}
            fallbackFocusRef={catalogSectionRef}
          />
        </>
      )}
    </DashboardLayout>
  );
}

export default ServicesPage;
