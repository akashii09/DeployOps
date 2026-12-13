import { useCallback, useEffect, useRef, useState } from 'react';
import axios from 'axios';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  GitBranch,
  GitCommit,
  Info,
  Loader2,
  Play,
  RefreshCw,
  X,
  XCircle,
} from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import StatusBadge from '../components/StatusBadge';
import { useAuth } from '../hooks/useAuth';
import DashboardLayout from '../layouts/DashboardLayout';
import {
  getDeploymentById,
  updateDeploymentStatus,
} from '../services/deploymentService';
import { getServiceById } from '../services/serviceService';
import { extractApiError } from '../utils/apiHelpers';
import {
  formatDateTime,
  formatLabel,
  formatOwnerDisplay,
} from '../utils/formatters';

const INITIAL_SERVICE_STATE = Object.freeze({
  data: null,
  isLoading: false,
  error: null,
});

function DeploymentDetailPage() {
  const { id } = useParams();
  const { user } = useAuth();

  const [deployment, setDeployment] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [loadError, setLoadError] = useState(null);

  const [serviceState, setServiceState] = useState(INITIAL_SERVICE_STATE);

  const [updatingStatus, setUpdatingStatus] = useState(null);
  const [actionError, setActionError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');

  const deploymentRequestIdRef = useRef(0);
  const serviceRequestIdRef = useRef(0);
  const deploymentControllerRef = useRef(null);
  const serviceControllerRef = useRef(null);

  const loadTargetService = useCallback(async (serviceId) => {
    if (!serviceId) {
      setServiceState(INITIAL_SERVICE_STATE);
      return;
    }

    if (serviceControllerRef.current) {
      serviceControllerRef.current.abort();
    }

    const controller = new AbortController();
    serviceControllerRef.current = controller;
    const requestId = ++serviceRequestIdRef.current;

    setServiceState((prev) => ({
      ...prev,
      isLoading: true,
      error: null,
    }));

    try {
      const response = await getServiceById(serviceId, {
        signal: controller.signal,
      });

      if (
        serviceRequestIdRef.current !== requestId ||
        controller.signal.aborted
      ) {
        return;
      }

      setServiceState({
        data: response?.data || null,
        isLoading: false,
        error: null,
      });
    } catch (err) {
      if (
        axios.isCancel(err) ||
        err?.code === 'ERR_CANCELED' ||
        serviceRequestIdRef.current !== requestId
      ) {
        return;
      }

      setServiceState({
        data: null,
        isLoading: false,
        error: extractApiError(err, 'Unable to load service metadata.'),
      });
    }
  }, []);

  const loadDeploymentDetails = useCallback(
    async (targetId, { background = false } = {}) => {
      if (deploymentControllerRef.current) {
        deploymentControllerRef.current.abort();
      }

      const controller = new AbortController();
      deploymentControllerRef.current = controller;
      const requestId = ++deploymentRequestIdRef.current;

      if (background) {
        setIsRefreshing(true);
      } else {
        setIsLoading(true);
        setDeployment(null);
        setServiceState(INITIAL_SERVICE_STATE);
      }
      setLoadError(null);

      try {
        const response = await getDeploymentById(targetId, {
          signal: controller.signal,
        });

        if (
          deploymentRequestIdRef.current !== requestId ||
          controller.signal.aborted
        ) {
          return;
        }

        const loaded = response?.data || null;
        setDeployment(loaded);
        setLoadError(null);

        if (loaded?.service) {
          loadTargetService(loaded.service);
        } else {
          setServiceState(INITIAL_SERVICE_STATE);
        }
      } catch (err) {
        if (
          axios.isCancel(err) ||
          err?.code === 'ERR_CANCELED' ||
          deploymentRequestIdRef.current !== requestId
        ) {
          return;
        }

        if (!background) {
          setDeployment(null);
        }
        setLoadError(
          extractApiError(
            err,
            'Unable to load deployment details. Please retry.'
          )
        );
      } finally {
        if (deploymentRequestIdRef.current === requestId) {
          setIsLoading(false);
          setIsRefreshing(false);
        }
      }
    },
    [loadTargetService]
  );

  useEffect(() => {
    setSuccessMessage('');
    setActionError('');
    setUpdatingStatus(null);
    setDeployment(null);
    setLoadError(null);
    setServiceState(INITIAL_SERVICE_STATE);

    loadDeploymentDetails(id, { background: false });

    return () => {
      if (deploymentControllerRef.current) {
        deploymentControllerRef.current.abort();
      }
      if (serviceControllerRef.current) {
        serviceControllerRef.current.abort();
      }
    };
  }, [id, loadDeploymentDetails]);

  const resolvedService = serviceState.data;
  const isAdmin = user?.role === 'admin';
  const isOwningDeveloper = Boolean(
    user?.role === 'developer' &&
      user?.id &&
      resolvedService?.owner &&
      String(resolvedService.owner) === String(user.id)
  );
  const canManageStatus = Boolean(deployment) && (isAdmin || isOwningDeveloper);

  const isTerminal =
    deployment?.status === 'successful' || deployment?.status === 'failed';
  const isPending = deployment?.status === 'pending';
  const isInProgress = deployment?.status === 'in_progress';
  const isServiceInactive =
    Boolean(resolvedService) && resolvedService.isActive === false;
  const canStartPending =
    isPending && Boolean(resolvedService) && resolvedService.isActive === true;

  const isSelfInitiated = Boolean(
    user?.id &&
      deployment?.initiatedBy &&
      String(deployment.initiatedBy) === String(user.id)
  );

  async function handleStatusTransition(targetStatus) {
    if (!deployment || updatingStatus || !canManageStatus) {
      return;
    }

    setActionError('');
    setSuccessMessage('');
    setUpdatingStatus(targetStatus);

    try {
      const response = await updateDeploymentStatus(deployment.id, targetStatus);
      const updated = response?.data || null;
      if (updated) {
        setDeployment(updated);
      }
      setSuccessMessage(
        `Deployment status updated to ${formatLabel(updated?.status || targetStatus)}.`
      );
      loadDeploymentDetails(id, { background: true });
    } catch (err) {
      const parsed = extractApiError(
        err,
        'Unable to update deployment status. Please try again.'
      );
      setActionError(parsed.message);
    } finally {
      setUpdatingStatus(null);
    }
  }

  function renderErrorScreen() {
    const status = loadError?.status;
    let heading = 'Unable to load deployment details';
    let description = loadError?.message || 'An unexpected error occurred.';
    let showRetry = true;

    if (status === 400) {
      heading = 'Invalid deployment ID';
      description =
        'The requested deployment identifier is not a valid 24-character ID.';
      showRetry = false;
    } else if (status === 403) {
      heading = 'Access denied';
      description =
        loadError?.message ||
        'You do not have permission to view this deployment.';
      showRetry = false;
    } else if (status === 404) {
      heading = 'Deployment not found';
      description =
        'This deployment does not exist or is not accessible with your account permissions.';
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
          <Link to="/deployments" className="btn btn-secondary btn-sm">
            <ArrowLeft size={15} aria-hidden="true" />
            <span>Back to Deployments</span>
          </Link>
          {showRetry && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => loadDeploymentDetails(id, { background: false })}
            >
              Retry
            </button>
          )}
        </div>
      </section>
    );
  }

  const pageTitle = deployment
    ? `Deployment ${deployment.version}`
    : 'Deployment Details';
  const pageSubtitle = deployment
    ? `${resolvedService?.name ? `${resolvedService.name} · ` : ''}${formatLabel(deployment.environment)}`
    : 'Inspecting release record';

  return (
    <DashboardLayout
      title={pageTitle}
      subtitle={pageSubtitle}
      headerActions={
        <div className="services-header-actions">
          <Link to="/deployments" className="btn btn-secondary btn-sm">
            <ArrowLeft size={14} aria-hidden="true" />
            <span>Deployments</span>
          </Link>

          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() =>
              loadDeploymentDetails(id, { background: Boolean(deployment) })
            }
            disabled={isLoading || isRefreshing}
            aria-label="Refresh deployment details"
          >
            <RefreshCw
              size={14}
              className={isLoading || isRefreshing ? 'icon-spin' : ''}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>
        </div>
      }
    >
      <div className="detail-breadcrumb">
        <Link to="/deployments" className="detail-back-link">
          <ArrowLeft size={15} aria-hidden="true" />
          <span>Back to Deployments</span>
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

      {isLoading && (
        <div
          className="detail-skeleton"
          role="status"
          aria-live="polite"
          aria-label="Loading deployment details"
        >
          <div className="panel-card skeleton-card">
            <div className="skeleton-line skeleton-line-md" />
            <div className="skeleton-line skeleton-line-sm" />
            <div className="skeleton-line skeleton-line-row" />
          </div>
          <div className="panel-card skeleton-card">
            <div className="skeleton-line skeleton-line-md" />
            <div className="skeleton-line skeleton-line-row" />
          </div>
        </div>
      )}

      {!isLoading && loadError && !deployment && renderErrorScreen()}

      {!isLoading && deployment && (
        <div className="detail-container">
          {loadError && (
            <div className="alert alert-error alert-dismissible" role="alert">
              <div className="alert-content">
                <AlertCircle
                  size={18}
                  aria-hidden="true"
                  className="alert-icon"
                />
                <span>{loadError.message}</span>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-xs"
                onClick={() => loadDeploymentDetails(id, { background: true })}
              >
                Retry
              </button>
            </div>
          )}

          {isServiceInactive && !isTerminal && (
            <div className="info-banner info-banner-warning" role="note">
              <Info size={18} className="info-banner-icon" aria-hidden="true" />
              <div className="info-banner-body">
                <strong>Target service is inactive</strong>
                <p>
                  {isPending
                    ? 'Pending deployments cannot be started for an inactive service, though you can mark this deployment failed.'
                    : 'This service is now inactive, but an in-progress deployment can still be completed or marked failed.'}
                </p>
              </div>
            </div>
          )}

          {/* Overview Card */}
          <section className="panel-card" aria-label="Deployment overview">
            <header className="detail-card-header">
              <div className="detail-identity">
                <div className="detail-title-row">
                  <h2 className="detail-service-name">{deployment.version}</h2>
                  <div className="activity-badges">
                    <StatusBadge value={deployment.environment} />
                    <StatusBadge value={deployment.status} />
                  </div>
                </div>
                <p className="detail-description">
                  {deployment.releaseNotes?.trim()
                    ? deployment.releaseNotes
                    : 'No release notes provided.'}
                </p>
              </div>
            </header>

            <dl className="detail-meta-grid">
              <div className="detail-meta-item">
                <dt className="detail-meta-label">Service</dt>
                <dd className="detail-meta-value">
                  <div className="deployment-service-cell">
                    {serviceState.isLoading ? (
                      <span className="detail-empty-val">
                        Loading service...
                      </span>
                    ) : resolvedService ? (
                      <>
                        <Link
                          to={`/services/${resolvedService.id}`}
                          className="service-name-link"
                        >
                          {resolvedService.name}
                        </Link>
                        {!resolvedService.isActive && (
                          <span className="service-inactive-note">
                            Inactive
                          </span>
                        )}
                      </>
                    ) : (
                      <>
                        <span className="detail-empty-val">
                          Service unavailable
                        </span>
                        {serviceState.error && deployment.service && (
                          <button
                            type="button"
                            className="inline-filter-link"
                            onClick={() => loadTargetService(deployment.service)}
                          >
                            Retry
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </dd>
              </div>

              <div className="detail-meta-item">
                <dt className="detail-meta-label">Initiated By</dt>
                <dd className="detail-meta-value">
                  {deployment.initiatedBy ? (
                    <span
                      className={`owner-tag ${isSelfInitiated ? 'owner-tag-self' : ''}`}
                    >
                      {formatOwnerDisplay(deployment.initiatedBy, user?.id)}
                    </span>
                  ) : (
                    <span className="detail-empty-val">Unknown</span>
                  )}
                </dd>
              </div>

              <div className="detail-meta-item">
                <dt className="detail-meta-label">Commit SHA</dt>
                <dd className="detail-meta-value detail-mono">
                  <span className="activity-code">
                    <GitCommit size={14} aria-hidden="true" />
                    <span>{deployment.commitSha}</span>
                  </span>
                </dd>
              </div>

              <div className="detail-meta-item">
                <dt className="detail-meta-label">Branch</dt>
                <dd className="detail-meta-value">
                  <span className="activity-code">
                    <GitBranch size={14} aria-hidden="true" />
                    <span>{deployment.branch || 'main'}</span>
                  </span>
                </dd>
              </div>

              <div className="detail-meta-item">
                <dt className="detail-meta-label">Deployment ID</dt>
                <dd className="detail-meta-value detail-mono">
                  {deployment.id}
                </dd>
              </div>

              <div className="detail-meta-item">
                <dt className="detail-meta-label">Created</dt>
                <dd className="detail-meta-value">
                  <time dateTime={deployment.createdAt}>
                    {formatDateTime(deployment.createdAt)}
                  </time>
                </dd>
              </div>

              <div className="detail-meta-item">
                <dt className="detail-meta-label">Started</dt>
                <dd className="detail-meta-value">
                  {deployment.startedAt ? (
                    <time dateTime={deployment.startedAt}>
                      {formatDateTime(deployment.startedAt)}
                    </time>
                  ) : (
                    <span className="detail-empty-val">Not started</span>
                  )}
                </dd>
              </div>

              <div className="detail-meta-item">
                <dt className="detail-meta-label">Finished</dt>
                <dd className="detail-meta-value">
                  {deployment.finishedAt ? (
                    <time dateTime={deployment.finishedAt}>
                      {formatDateTime(deployment.finishedAt)}
                    </time>
                  ) : (
                    <span className="detail-empty-val">Not finished</span>
                  )}
                </dd>
              </div>

              <div className="detail-meta-item">
                <dt className="detail-meta-label">Last Updated</dt>
                <dd className="detail-meta-value">
                  <time dateTime={deployment.updatedAt}>
                    {formatDateTime(deployment.updatedAt)}
                  </time>
                </dd>
              </div>
            </dl>
          </section>

          {/* Status Lifecycle Card */}
          <section className="panel-card" aria-label="Deployment status lifecycle">
            <header className="panel-header">
              <div>
                <h2 className="panel-title">Status Lifecycle</h2>
                <p className="panel-subtitle">
                  {isTerminal
                    ? 'This deployment has reached a terminal state.'
                    : canManageStatus
                      ? 'Advance or fail this deployment using allowed lifecycle transitions.'
                      : 'Read-only status view.'}
                </p>
              </div>
              <StatusBadge value={deployment.status} />
            </header>

            {actionError && (
              <div className="alert alert-error" role="alert">
                <AlertCircle
                  size={18}
                  aria-hidden="true"
                  className="alert-icon"
                />
                <span>{actionError}</span>
              </div>
            )}

            {isTerminal ? (
              <p className="lifecycle-terminal-note">
                Status is terminal (<StatusBadge value={deployment.status} />
                ). No further transitions are permitted.
              </p>
            ) : !canManageStatus ? (
              <p className="lifecycle-terminal-note">
                {user?.role === 'viewer'
                  ? 'Viewer accounts have read-only access and cannot change deployment status.'
                  : serviceState.isLoading
                    ? 'Verifying service permissions...'
                    : 'Only Admins or the service owner can transition deployment status.'}
              </p>
            ) : (
              <div className="lifecycle-actions-wrap">
                {isPending && (
                  <>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => handleStatusTransition('in_progress')}
                      disabled={Boolean(updatingStatus) || !canStartPending}
                      title={
                        isServiceInactive
                          ? 'Cannot start a deployment for an inactive service'
                          : undefined
                      }
                    >
                      {updatingStatus === 'in_progress' ? (
                        <>
                          <Loader2
                            size={15}
                            className="icon-spin"
                            aria-hidden="true"
                          />
                          <span>Starting...</span>
                        </>
                      ) : (
                        <>
                          <Play size={14} aria-hidden="true" />
                          <span>Start Deployment</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      className="btn btn-danger-outline btn-sm"
                      onClick={() => handleStatusTransition('failed')}
                      disabled={Boolean(updatingStatus)}
                    >
                      {updatingStatus === 'failed' ? (
                        <>
                          <Loader2
                            size={15}
                            className="icon-spin"
                            aria-hidden="true"
                          />
                          <span>Updating...</span>
                        </>
                      ) : (
                        <>
                          <XCircle size={15} aria-hidden="true" />
                          <span>Fail Deployment</span>
                        </>
                      )}
                    </button>
                  </>
                )}

                {isInProgress && (
                  <>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => handleStatusTransition('successful')}
                      disabled={Boolean(updatingStatus)}
                    >
                      {updatingStatus === 'successful' ? (
                        <>
                          <Loader2
                            size={15}
                            className="icon-spin"
                            aria-hidden="true"
                          />
                          <span>Completing...</span>
                        </>
                      ) : (
                        <>
                          <CheckCircle2 size={15} aria-hidden="true" />
                          <span>Complete Deployment</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      className="btn btn-danger-outline btn-sm"
                      onClick={() => handleStatusTransition('failed')}
                      disabled={Boolean(updatingStatus)}
                    >
                      {updatingStatus === 'failed' ? (
                        <>
                          <Loader2
                            size={15}
                            className="icon-spin"
                            aria-hidden="true"
                          />
                          <span>Updating...</span>
                        </>
                      ) : (
                        <>
                          <XCircle size={15} aria-hidden="true" />
                          <span>Fail Deployment</span>
                        </>
                      )}
                    </button>
                  </>
                )}
              </div>
            )}
          </section>
        </div>
      )}
    </DashboardLayout>
  );
}

export default DeploymentDetailPage;
