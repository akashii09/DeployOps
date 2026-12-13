import { useCallback, useEffect, useRef, useState } from 'react';
import axios from 'axios';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  GitCommit,
  Info,
  Lock,
  Pencil,
  PowerOff,
  RefreshCw,
  Rocket,
  X,
} from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import DeactivateServiceModal from '../components/DeactivateServiceModal';
import ServiceFormModal from '../components/ServiceFormModal';
import StatusBadge from '../components/StatusBadge';
import { useAuth } from '../hooks/useAuth';
import DashboardLayout from '../layouts/DashboardLayout';
import { listDeployments } from '../services/deploymentService';
import { listIncidents } from '../services/incidentService';
import { getServiceById } from '../services/serviceService';
import { extractApiError } from '../utils/apiHelpers';
import {
  formatDateTime,
  formatOwnerDisplay,
  formatShortSha,
} from '../utils/formatters';

const INITIAL_ACTIVITY_STATE = Object.freeze({
  items: [],
  total: 0,
  isLoading: false,
  error: null,
});

function isSafeHttpUrl(value) {
  return typeof value === 'string' && /^https?:\/\/.+/.test(value.trim());
}

function ServiceDetailPage() {
  const { id } = useParams();
  const { user } = useAuth();

  const [service, setService] = useState(null);
  const [isLoadingService, setIsLoadingService] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [serviceError, setServiceError] = useState(null);

  const [deploymentsState, setDeploymentsState] = useState(
    INITIAL_ACTIVITY_STATE
  );
  const [incidentsState, setIncidentsState] = useState(INITIAL_ACTIVITY_STATE);

  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isDeactivateModalOpen, setIsDeactivateModalOpen] = useState(false);
  const [successMessage, setSuccessMessage] = useState('');

  const serviceRequestIdRef = useRef(0);
  const deploymentsRequestIdRef = useRef(0);
  const incidentsRequestIdRef = useRef(0);

  const serviceControllerRef = useRef(null);
  const deploymentsControllerRef = useRef(null);
  const incidentsControllerRef = useRef(null);

  const editTriggerRef = useRef(null);
  const deactivateTriggerRef = useRef(null);
  const mainSectionRef = useRef(null);

  const checkCanViewActivity = useCallback(
    (targetService) => {
      if (!user || !targetService) {
        return false;
      }
      if (user.role === 'admin' || user.role === 'viewer') {
        return true;
      }
      if (user.role === 'developer') {
        return Boolean(
          user.id && String(targetService.owner) === String(user.id)
        );
      }
      return false;
    },
    [user]
  );

  const loadDeployments = useCallback(async (serviceId) => {
    if (deploymentsControllerRef.current) {
      deploymentsControllerRef.current.abort();
    }

    const controller = new AbortController();
    deploymentsControllerRef.current = controller;
    const requestId = ++deploymentsRequestIdRef.current;

    setDeploymentsState((prev) => ({
      ...prev,
      isLoading: true,
      error: null,
    }));

    try {
      const response = await listDeployments(
        {
          service: serviceId,
          page: 1,
          limit: 5,
          sortBy: 'createdAt',
          sortOrder: 'desc',
        },
        { signal: controller.signal }
      );

      if (
        deploymentsRequestIdRef.current !== requestId ||
        controller.signal.aborted
      ) {
        return;
      }

      setDeploymentsState({
        items: Array.isArray(response?.data) ? response.data : [],
        total: response?.pagination?.total ?? 0,
        isLoading: false,
        error: null,
      });
    } catch (err) {
      if (
        axios.isCancel(err) ||
        err?.code === 'ERR_CANCELED' ||
        deploymentsRequestIdRef.current !== requestId
      ) {
        return;
      }

      setDeploymentsState({
        items: [],
        total: 0,
        isLoading: false,
        error: extractApiError(
          err,
          'Unable to load recent deployments for this service.'
        ),
      });
    }
  }, []);

  const loadIncidents = useCallback(async (serviceId) => {
    if (incidentsControllerRef.current) {
      incidentsControllerRef.current.abort();
    }

    const controller = new AbortController();
    incidentsControllerRef.current = controller;
    const requestId = ++incidentsRequestIdRef.current;

    setIncidentsState((prev) => ({
      ...prev,
      isLoading: true,
      error: null,
    }));

    try {
      const response = await listIncidents(
        {
          service: serviceId,
          page: 1,
          limit: 5,
          sortBy: 'createdAt',
          sortOrder: 'desc',
        },
        { signal: controller.signal }
      );

      if (
        incidentsRequestIdRef.current !== requestId ||
        controller.signal.aborted
      ) {
        return;
      }

      setIncidentsState({
        items: Array.isArray(response?.data) ? response.data : [],
        total: response?.pagination?.total ?? 0,
        isLoading: false,
        error: null,
      });
    } catch (err) {
      if (
        axios.isCancel(err) ||
        err?.code === 'ERR_CANCELED' ||
        incidentsRequestIdRef.current !== requestId
      ) {
        return;
      }

      setIncidentsState({
        items: [],
        total: 0,
        isLoading: false,
        error: extractApiError(
          err,
          'Unable to load recent incidents for this service.'
        ),
      });
    }
  }, []);

  const loadServiceDetails = useCallback(
    async (targetId, { background = false } = {}) => {
      if (serviceControllerRef.current) {
        serviceControllerRef.current.abort();
      }

      const controller = new AbortController();
      serviceControllerRef.current = controller;
      const requestId = ++serviceRequestIdRef.current;

      if (background) {
        setIsRefreshing(true);
      } else {
        setIsLoadingService(true);
        setService(null);
      }
      setServiceError(null);

      try {
        const response = await getServiceById(targetId, {
          signal: controller.signal,
        });

        if (
          serviceRequestIdRef.current !== requestId ||
          controller.signal.aborted
        ) {
          return;
        }

        const loadedService = response?.data || null;
        setService(loadedService);
        setServiceError(null);

        if (loadedService && checkCanViewActivity(loadedService)) {
          loadDeployments(loadedService.id);
          loadIncidents(loadedService.id);
        } else {
          if (deploymentsControllerRef.current) {
            deploymentsControllerRef.current.abort();
          }
          if (incidentsControllerRef.current) {
            incidentsControllerRef.current.abort();
          }
          setDeploymentsState(INITIAL_ACTIVITY_STATE);
          setIncidentsState(INITIAL_ACTIVITY_STATE);
        }
      } catch (err) {
        if (
          axios.isCancel(err) ||
          err?.code === 'ERR_CANCELED' ||
          serviceRequestIdRef.current !== requestId
        ) {
          return;
        }

        if (!background) {
          setService(null);
        }
        setServiceError(
          extractApiError(err, 'Unable to load service details. Please retry.')
        );
      } finally {
        if (serviceRequestIdRef.current === requestId) {
          setIsLoadingService(false);
          setIsRefreshing(false);
        }
      }
    },
    [checkCanViewActivity, loadDeployments, loadIncidents]
  );

  useEffect(() => {
    setSuccessMessage('');
    setIsEditModalOpen(false);
    setIsDeactivateModalOpen(false);
    setDeploymentsState(INITIAL_ACTIVITY_STATE);
    setIncidentsState(INITIAL_ACTIVITY_STATE);

    loadServiceDetails(id, { background: false });

    return () => {
      if (serviceControllerRef.current) {
        serviceControllerRef.current.abort();
      }
      if (deploymentsControllerRef.current) {
        deploymentsControllerRef.current.abort();
      }
      if (incidentsControllerRef.current) {
        incidentsControllerRef.current.abort();
      }
    };
  }, [id, loadServiceDetails]);

  const isAdmin = user?.role === 'admin';
  const isOwnedByCurrentUser = Boolean(
    user?.id && service?.owner && String(service.owner) === String(user.id)
  );
  const canEdit =
    Boolean(service) &&
    (isAdmin || (user?.role === 'developer' && isOwnedByCurrentUser));
  const canDeactivate = canEdit && Boolean(service?.isActive);
  const canViewActivity = checkCanViewActivity(service);

  const pageTitle = service?.name || 'Service Details';
  const pageSubtitle = service
    ? 'Service configuration, ownership, and recent operational activity'
    : 'Inspecting service record';

  function renderErrorState() {
    const status = serviceError?.status;
    let heading = 'Unable to load service details';
    let description = serviceError?.message || 'An unexpected error occurred.';
    let showRetry = true;

    if (status === 400) {
      heading = 'Invalid service ID';
      description =
        'The requested service identifier is not a valid 24-character ID.';
      showRetry = false;
    } else if (status === 404) {
      heading = 'Service not found';
      description =
        'This service does not exist or may have been removed from the database.';
      showRetry = false;
    } else if (status === 429) {
      heading = 'Too many requests';
    }

    return (
      <section className="panel-card detail-error-state" role="alert">
        <div className="dashboard-error-content">
          <AlertCircle
            size={24}
            className="dashboard-error-icon"
            aria-hidden="true"
          />
          <div>
            <h2 className="dashboard-error-title">{heading}</h2>
            <p className="dashboard-error-message">{description}</p>
          </div>
        </div>

        <div className="detail-error-actions">
          <Link to="/services" className="btn btn-secondary btn-sm">
            <ArrowLeft size={15} aria-hidden="true" />
            <span>Back to Services</span>
          </Link>
          {showRetry && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => loadServiceDetails(id, { background: false })}
            >
              Retry
            </button>
          )}
        </div>
      </section>
    );
  }

  return (
    <DashboardLayout
      title={pageTitle}
      subtitle={pageSubtitle}
      headerActions={
        <div className="services-header-actions">
          <Link to="/services" className="btn btn-secondary btn-sm">
            <ArrowLeft size={14} aria-hidden="true" />
            <span>Services</span>
          </Link>

          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() =>
              loadServiceDetails(id, { background: Boolean(service) })
            }
            disabled={isLoadingService || isRefreshing}
            aria-label="Refresh service details"
          >
            <RefreshCw
              size={14}
              className={isLoadingService || isRefreshing ? 'icon-spin' : ''}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>
        </div>
      }
    >
      <div className="detail-breadcrumb">
        <Link to="/services" className="detail-back-link">
          <ArrowLeft size={15} aria-hidden="true" />
          <span>Back to Services</span>
        </Link>
      </div>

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

      {isLoadingService && (
        <div
          className="detail-skeleton"
          role="status"
          aria-live="polite"
          aria-label="Loading service details"
        >
          <div className="panel-card skeleton-card">
            <div className="skeleton-line skeleton-line-md" />
            <div className="skeleton-line skeleton-line-sm" />
            <div className="skeleton-line skeleton-line-row" />
          </div>
          <div className="recent-grid">
            <div className="panel-card skeleton-card">
              <div className="skeleton-line skeleton-line-md" />
              <div className="skeleton-line skeleton-line-row" />
              <div className="skeleton-line skeleton-line-row" />
            </div>
            <div className="panel-card skeleton-card">
              <div className="skeleton-line skeleton-line-md" />
              <div className="skeleton-line skeleton-line-row" />
              <div className="skeleton-line skeleton-line-row" />
            </div>
          </div>
        </div>
      )}

      {!isLoadingService && serviceError && !service && renderErrorState()}

      {!isLoadingService && service && (
        <div
          ref={mainSectionRef}
          tabIndex={-1}
          className="detail-container panel-card-focusable"
        >
          {serviceError && (
            <div className="alert alert-error alert-dismissible" role="alert">
              <div className="alert-content">
                <AlertCircle
                  size={18}
                  aria-hidden="true"
                  className="alert-icon"
                />
                <span>{serviceError.message}</span>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-xs"
                onClick={() => loadServiceDetails(id, { background: true })}
              >
                Retry
              </button>
            </div>
          )}

          {!service.isActive && (
            <div className="info-banner info-banner-warning" role="note">
              <Info size={18} className="info-banner-icon" aria-hidden="true" />
              <div className="info-banner-body">
                <strong>This service is inactive</strong>
                <p>
                  Existing deployment and incident history remains available,
                  but new deployments and incidents are blocked. Reactivation is
                  not available through the UI.
                </p>
              </div>
            </div>
          )}

          <section className="panel-card" aria-label="Service overview">
            <header className="detail-card-header">
              <div className="detail-identity">
                <div className="detail-title-row">
                  <h2 className="detail-service-name">{service.name}</h2>
                  <div className="activity-badges">
                    <StatusBadge value={service.environment} />
                    <StatusBadge
                      value={service.isActive ? 'active' : 'inactive'}
                    />
                    {isOwnedByCurrentUser && (
                      <span className="owner-tag owner-tag-self">
                        Owned by you
                      </span>
                    )}
                  </div>
                </div>
                <p className="detail-description">
                  {service.description?.trim()
                    ? service.description
                    : 'No description provided.'}
                </p>
              </div>

              {canEdit && (
                <div className="detail-actions">
                  <button
                    ref={editTriggerRef}
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => {
                      setSuccessMessage('');
                      setIsEditModalOpen(true);
                    }}
                  >
                    <Pencil size={14} aria-hidden="true" />
                    <span>Edit</span>
                  </button>

                  {canDeactivate && (
                    <button
                      ref={deactivateTriggerRef}
                      type="button"
                      className="btn btn-danger-outline btn-sm"
                      onClick={() => {
                        setSuccessMessage('');
                        setIsDeactivateModalOpen(true);
                      }}
                    >
                      <PowerOff size={14} aria-hidden="true" />
                      <span>Deactivate</span>
                    </button>
                  )}
                </div>
              )}
            </header>

            <dl className="detail-meta-grid">
              <div className="detail-meta-item">
                <dt className="detail-meta-label">Owner</dt>
                <dd className="detail-meta-value">
                  <span
                    className={`owner-tag ${isOwnedByCurrentUser ? 'owner-tag-self' : ''}`}
                  >
                    {formatOwnerDisplay(service.owner, user?.id)}
                  </span>
                </dd>
              </div>

              <div className="detail-meta-item">
                <dt className="detail-meta-label">Service ID</dt>
                <dd className="detail-meta-value detail-mono">{service.id}</dd>
              </div>

              <div className="detail-meta-item">
                <dt className="detail-meta-label">Repository URL</dt>
                <dd className="detail-meta-value">
                  {isSafeHttpUrl(service.repositoryUrl) ? (
                    <a
                      href={service.repositoryUrl.trim()}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="external-link"
                    >
                      <span>{service.repositoryUrl.trim()}</span>
                      <ExternalLink size={13} aria-hidden="true" />
                    </a>
                  ) : service.repositoryUrl ? (
                    <span>{service.repositoryUrl}</span>
                  ) : (
                    <span className="detail-empty-val">Not configured</span>
                  )}
                </dd>
              </div>

              <div className="detail-meta-item">
                <dt className="detail-meta-label">Health Check URL</dt>
                <dd className="detail-meta-value">
                  {isSafeHttpUrl(service.healthCheckUrl) ? (
                    <a
                      href={service.healthCheckUrl.trim()}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="external-link"
                    >
                      <span>{service.healthCheckUrl.trim()}</span>
                      <ExternalLink size={13} aria-hidden="true" />
                    </a>
                  ) : service.healthCheckUrl ? (
                    <span>{service.healthCheckUrl}</span>
                  ) : (
                    <span className="detail-empty-val">Not configured</span>
                  )}
                </dd>
              </div>

              <div className="detail-meta-item">
                <dt className="detail-meta-label">Created</dt>
                <dd className="detail-meta-value">
                  <time dateTime={service.createdAt}>
                    {formatDateTime(service.createdAt)}
                  </time>
                </dd>
              </div>

              <div className="detail-meta-item">
                <dt className="detail-meta-label">Last Updated</dt>
                <dd className="detail-meta-value">
                  <time dateTime={service.updatedAt}>
                    {formatDateTime(service.updatedAt)}
                  </time>
                </dd>
              </div>
            </dl>
          </section>

          <section
            className="recent-grid"
            aria-label="Recent service deployments and incidents"
          >
            {/* Recent Deployments Panel */}
            <div className="panel-card">
              <header className="panel-header">
                <div>
                  <h2 className="panel-title">Recent Deployments</h2>
                  <p className="panel-subtitle">
                    Latest 5 releases for this service
                  </p>
                </div>
                {canViewActivity &&
                  !deploymentsState.isLoading &&
                  !deploymentsState.error && (
                    <span className="panel-total">
                      {deploymentsState.total} total
                    </span>
                  )}
              </header>

              {!canViewActivity && (
                <div className="empty-state restricted-state" role="note">
                  <Lock size={22} className="empty-icon" aria-hidden="true" />
                  <p className="empty-title">Deployment activity restricted</p>
                  <p className="empty-subtitle">
                    Developers can view deployment history only for services
                    they own.
                  </p>
                </div>
              )}

              {canViewActivity && deploymentsState.isLoading && (
                <div
                  className="services-skeleton"
                  role="status"
                  aria-live="polite"
                  aria-label="Loading recent deployments"
                >
                  <div className="skeleton-line skeleton-line-row" />
                  <div className="skeleton-line skeleton-line-row" />
                  <div className="skeleton-line skeleton-line-row" />
                </div>
              )}

              {canViewActivity &&
                !deploymentsState.isLoading &&
                deploymentsState.error && (
                  <div className="panel-error-box" role="alert">
                    <div className="panel-error-content">
                      <AlertCircle
                        size={18}
                        className="dashboard-error-icon"
                        aria-hidden="true"
                      />
                      <span>{deploymentsState.error.message}</span>
                    </div>
                    <button
                      type="button"
                      className="btn btn-secondary btn-xs"
                      onClick={() => loadDeployments(service.id)}
                    >
                      Retry
                    </button>
                  </div>
                )}

              {canViewActivity &&
                !deploymentsState.isLoading &&
                !deploymentsState.error &&
                deploymentsState.items.length === 0 && (
                  <div className="empty-state">
                    <Rocket
                      size={24}
                      className="empty-icon"
                      aria-hidden="true"
                    />
                    <p className="empty-title">No deployments recorded</p>
                    <p className="empty-subtitle">
                      Releases targeting this service will appear here.
                    </p>
                  </div>
                )}

              {canViewActivity &&
                !deploymentsState.isLoading &&
                !deploymentsState.error &&
                deploymentsState.items.length > 0 && (
                  <ul className="activity-list">
                    {deploymentsState.items.map((deployment) => (
                      <li key={deployment.id} className="activity-item">
                        <div className="activity-main">
                          <div className="activity-title-row">
                            <span className="activity-version">
                              {deployment.version}
                            </span>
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
                          <div className="activity-meta-row">
                            <span>
                              By{' '}
                              {formatOwnerDisplay(
                                deployment.initiatedBy,
                                user?.id
                              )}
                            </span>
                            <span>·</span>
                            <time dateTime={deployment.createdAt}>
                              {formatDateTime(deployment.createdAt)}
                            </time>
                          </div>
                        </div>
                        <div className="activity-badges">
                          <StatusBadge value={deployment.environment} />
                          <StatusBadge value={deployment.status} />
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
            </div>

            {/* Recent Incidents Panel */}
            <div className="panel-card">
              <header className="panel-header">
                <div>
                  <h2 className="panel-title">Recent Incidents</h2>
                  <p className="panel-subtitle">
                    Latest 5 incidents for this service
                  </p>
                </div>
                {canViewActivity &&
                  !incidentsState.isLoading &&
                  !incidentsState.error && (
                    <span className="panel-total">
                      {incidentsState.total} total
                    </span>
                  )}
              </header>

              {!canViewActivity && (
                <div className="empty-state restricted-state" role="note">
                  <Lock size={22} className="empty-icon" aria-hidden="true" />
                  <p className="empty-title">Incident activity restricted</p>
                  <p className="empty-subtitle">
                    Developers can view incident history only for services they
                    own.
                  </p>
                </div>
              )}

              {canViewActivity && incidentsState.isLoading && (
                <div
                  className="services-skeleton"
                  role="status"
                  aria-live="polite"
                  aria-label="Loading recent incidents"
                >
                  <div className="skeleton-line skeleton-line-row" />
                  <div className="skeleton-line skeleton-line-row" />
                  <div className="skeleton-line skeleton-line-row" />
                </div>
              )}

              {canViewActivity &&
                !incidentsState.isLoading &&
                incidentsState.error && (
                  <div className="panel-error-box" role="alert">
                    <div className="panel-error-content">
                      <AlertCircle
                        size={18}
                        className="dashboard-error-icon"
                        aria-hidden="true"
                      />
                      <span>{incidentsState.error.message}</span>
                    </div>
                    <button
                      type="button"
                      className="btn btn-secondary btn-xs"
                      onClick={() => loadIncidents(service.id)}
                    >
                      Retry
                    </button>
                  </div>
                )}

              {canViewActivity &&
                !incidentsState.isLoading &&
                !incidentsState.error &&
                incidentsState.items.length === 0 && (
                  <div className="empty-state">
                    <AlertTriangle
                      size={24}
                      className="empty-icon"
                      aria-hidden="true"
                    />
                    <p className="empty-title">No incidents recorded</p>
                    <p className="empty-subtitle">
                      Service disruptions linked to this service will appear
                      here.
                    </p>
                  </div>
                )}

              {canViewActivity &&
                !incidentsState.isLoading &&
                !incidentsState.error &&
                incidentsState.items.length > 0 && (
                  <ul className="activity-list">
                    {incidentsState.items.map((incident) => {
                      const timestamp =
                        incident.startedAt || incident.createdAt;
                      return (
                        <li key={incident.id} className="activity-item">
                          <div className="activity-main">
                            <div className="activity-title-row">
                              <span className="activity-primary">
                                {incident.title}
                              </span>
                            </div>
                            <div className="activity-meta-row">
                              <span>
                                Reported by{' '}
                                {formatOwnerDisplay(
                                  incident.reportedBy,
                                  user?.id
                                )}
                              </span>
                              <span>·</span>
                              <time dateTime={timestamp}>
                                {formatDateTime(timestamp)}
                              </time>
                            </div>
                          </div>
                          <div className="activity-badges">
                            <StatusBadge value={incident.severity} />
                            <StatusBadge value={incident.status} />
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
            </div>
          </section>
        </div>
      )}

      {canEdit && (
        <ServiceFormModal
          mode="edit"
          initialService={service}
          isOpen={isEditModalOpen}
          onClose={() => setIsEditModalOpen(false)}
          onSuccess={(updatedService) => {
            setIsEditModalOpen(false);
            if (updatedService) {
              setService(updatedService);
            }
            setSuccessMessage(
              updatedService?.name
                ? `Service "${updatedService.name}" updated successfully.`
                : 'Service updated successfully.'
            );
            loadServiceDetails(id, { background: true });
          }}
          currentUserRole={user?.role}
          currentUserId={user?.id}
          returnFocusRef={editTriggerRef}
          fallbackFocusRef={mainSectionRef}
        />
      )}

      {canEdit && (
        <DeactivateServiceModal
          service={service}
          isOpen={isDeactivateModalOpen}
          onClose={() => setIsDeactivateModalOpen(false)}
          onSuccess={(deactivatedService) => {
            setIsDeactivateModalOpen(false);
            if (deactivatedService) {
              setService(deactivatedService);
            }
            setSuccessMessage(
              deactivatedService?.name
                ? `Service "${deactivatedService.name}" deactivated successfully.`
                : 'Service deactivated successfully.'
            );
            loadServiceDetails(id, { background: true });
          }}
          currentUserRole={user?.role}
          currentUserId={user?.id}
          returnFocusRef={deactivateTriggerRef}
          fallbackFocusRef={mainSectionRef}
        />
      )}
    </DashboardLayout>
  );
}

export default ServiceDetailPage;
