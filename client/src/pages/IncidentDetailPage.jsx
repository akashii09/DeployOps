import { useCallback, useEffect, useRef, useState } from 'react';
import axios from 'axios';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ArrowRightLeft,
  CheckCircle2,
  Flame,
  GitCommit,
  Info,
  Link2,
  Loader2,
  MessageSquare,
  Pencil,
  PlusCircle,
  RefreshCw,
  Rocket,
  UserCheck,
  X,
} from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import IncidentAssignModal from '../components/incidents/IncidentAssignModal';
import IncidentEditModal from '../components/incidents/IncidentEditModal';
import IncidentLinkDeploymentModal from '../components/incidents/IncidentLinkDeploymentModal';
import IncidentStatusModal from '../components/incidents/IncidentStatusModal';
import StatusBadge from '../components/StatusBadge';
import { useAuth } from '../hooks/useAuth';
import DashboardLayout from '../layouts/DashboardLayout';
import { getDeploymentById } from '../services/deploymentService';
import {
  addIncidentComment,
  getIncidentById,
  updateIncident,
} from '../services/incidentService';
import { getServiceById } from '../services/serviceService';
import { extractApiError } from '../utils/apiHelpers';
import {
  formatDateTime,
  formatLabel,
  formatOwnerDisplay,
  formatShortSha,
} from '../utils/formatters';

const MAX_TIMELINE_ENTRIES = 100;

const INCIDENT_STATUS_ACTIONS = Object.freeze({
  open: [
    {
      targetStatus: 'acknowledged',
      label: 'Acknowledge',
      variant: 'btn-secondary',
    },
    {
      targetStatus: 'investigating',
      label: 'Start Investigation',
      variant: 'btn-primary',
    },
  ],
  acknowledged: [
    {
      targetStatus: 'investigating',
      label: 'Start Investigation',
      variant: 'btn-primary',
    },
  ],
  investigating: [
    {
      targetStatus: 'resolved',
      label: 'Resolve Incident',
      variant: 'btn-primary',
    },
  ],
  resolved: [
    {
      targetStatus: 'open',
      label: 'Reopen Incident',
      variant: 'btn-secondary',
    },
    {
      targetStatus: 'closed',
      label: 'Close Incident',
      variant: 'btn-danger-outline',
    },
  ],
  closed: [],
});

const INITIAL_SUBRESOURCE_STATE = Object.freeze({
  data: null,
  isLoading: false,
  error: null,
});

const TIMELINE_EVENT_META = Object.freeze({
  created: {
    label: 'Incident Created',
    tone: 'danger',
    Icon: PlusCircle,
  },
  status_change: {
    label: 'Status Changed',
    tone: 'info',
    Icon: ArrowRightLeft,
  },
  severity_change: {
    label: 'Severity Changed',
    tone: 'warning',
    Icon: Flame,
  },
  assignment: {
    label: 'Assignment Updated',
    tone: 'purple',
    Icon: UserCheck,
  },
  comment: {
    label: 'Comment',
    tone: 'neutral',
    Icon: MessageSquare,
  },
  deployment_linked: {
    label: 'Deployment Linked',
    tone: 'info',
    Icon: Rocket,
  },
  resolved: {
    label: 'Incident Resolved',
    tone: 'success',
    Icon: CheckCircle2,
  },
});

function getTimelineEventMeta(eventType) {
  return (
    TIMELINE_EVENT_META[eventType] || {
      label: formatLabel(eventType || 'event'),
      tone: 'neutral',
      Icon: Info,
    }
  );
}

function formatShortId(value) {
  if (!value) {
    return 'Unknown';
  }
  const normalized = String(value);
  if (normalized.length <= 12) {
    return normalized;
  }
  return `${normalized.slice(0, 6)}...${normalized.slice(-4)}`;
}

function IncidentDetailPage() {
  const { id } = useParams();
  const { user } = useAuth();

  const [incident, setIncident] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [loadError, setLoadError] = useState(null);

  const [serviceState, setServiceState] = useState(INITIAL_SUBRESOURCE_STATE);
  const [deploymentState, setDeploymentState] = useState(
    INITIAL_SUBRESOURCE_STATE
  );
  const [pendingStatusTarget, setPendingStatusTarget] = useState(null);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isAssignModalOpen, setIsAssignModalOpen] = useState(false);
  const [isLinkDeploymentModalOpen, setIsLinkDeploymentModalOpen] =
    useState(false);
  const [knownDevelopersById, setKnownDevelopersById] = useState({});
  const [assignError, setAssignError] = useState('');
  const [isSubmittingAssign, setIsSubmittingAssign] = useState(false);
  const [successMessage, setSuccessMessage] = useState('');
  const [commentMessage, setCommentMessage] = useState('');
  const [commentError, setCommentError] = useState('');
  const [isSubmittingComment, setIsSubmittingComment] = useState(false);

  const incidentRequestIdRef = useRef(0);
  const serviceRequestIdRef = useRef(0);
  const deploymentRequestIdRef = useRef(0);

  const incidentControllerRef = useRef(null);
  const serviceControllerRef = useRef(null);
  const deploymentControllerRef = useRef(null);

  const lifecycleTriggerRef = useRef(null);
  const lifecycleSectionRef = useRef(null);
  const editTriggerRef = useRef(null);
  const assignTriggerRef = useRef(null);
  const linkDeploymentTriggerRef = useRef(null);
  const overviewSectionRef = useRef(null);
  const commentTextareaRef = useRef(null);
  const commentSubmitInFlightRef = useRef(false);
  const assignSubmitInFlightRef = useRef(false);
  const activeIncidentIdRef = useRef(id);

  const loadTargetService = useCallback(async (serviceId) => {
    if (serviceControllerRef.current) {
      serviceControllerRef.current.abort();
      serviceControllerRef.current = null;
    }

    if (!serviceId) {
      serviceRequestIdRef.current += 1;
      setServiceState(INITIAL_SUBRESOURCE_STATE);
      return;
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

  const loadTargetDeployment = useCallback(async (deploymentId) => {
    if (deploymentControllerRef.current) {
      deploymentControllerRef.current.abort();
      deploymentControllerRef.current = null;
    }

    if (!deploymentId) {
      deploymentRequestIdRef.current += 1;
      setDeploymentState(INITIAL_SUBRESOURCE_STATE);
      return;
    }

    const controller = new AbortController();
    deploymentControllerRef.current = controller;
    const requestId = ++deploymentRequestIdRef.current;

    setDeploymentState((prev) => ({
      ...prev,
      isLoading: true,
      error: null,
    }));

    try {
      const response = await getDeploymentById(deploymentId, {
        signal: controller.signal,
      });

      if (
        deploymentRequestIdRef.current !== requestId ||
        controller.signal.aborted
      ) {
        return;
      }

      setDeploymentState({
        data: response?.data || null,
        isLoading: false,
        error: null,
      });
    } catch (err) {
      if (
        axios.isCancel(err) ||
        err?.code === 'ERR_CANCELED' ||
        deploymentRequestIdRef.current !== requestId
      ) {
        return;
      }

      setDeploymentState({
        data: null,
        isLoading: false,
        error: extractApiError(err, 'Unable to load linked deployment.'),
      });
    }
  }, []);

  const loadIncidentDetails = useCallback(
    async (targetId, { background = false } = {}) => {
      if (incidentControllerRef.current) {
        incidentControllerRef.current.abort();
      }

      const controller = new AbortController();
      incidentControllerRef.current = controller;
      const requestId = ++incidentRequestIdRef.current;

      if (background) {
        setIsRefreshing(true);
      } else {
        setIsLoading(true);
        setIncident(null);
        setServiceState(INITIAL_SUBRESOURCE_STATE);
        setDeploymentState(INITIAL_SUBRESOURCE_STATE);
      }
      setLoadError(null);

      try {
        const response = await getIncidentById(targetId, {
          signal: controller.signal,
        });

        if (
          incidentRequestIdRef.current !== requestId ||
          controller.signal.aborted
        ) {
          return;
        }

        const loaded = response?.data || null;
        setIncident(loaded);
        setLoadError(null);

        if (loaded?.service) {
          loadTargetService(loaded.service);
        } else {
          setServiceState(INITIAL_SUBRESOURCE_STATE);
        }

        if (loaded?.deployment) {
          loadTargetDeployment(loaded.deployment);
        } else {
          setDeploymentState(INITIAL_SUBRESOURCE_STATE);
        }
      } catch (err) {
        if (
          axios.isCancel(err) ||
          err?.code === 'ERR_CANCELED' ||
          incidentRequestIdRef.current !== requestId
        ) {
          return;
        }

        if (!background) {
          setIncident(null);
          setServiceState(INITIAL_SUBRESOURCE_STATE);
          setDeploymentState(INITIAL_SUBRESOURCE_STATE);
        }
        setLoadError(
          extractApiError(err, 'Unable to load incident details. Please retry.')
        );
      } finally {
        if (incidentRequestIdRef.current === requestId) {
          setIsLoading(false);
          setIsRefreshing(false);
        }
      }
    },
    [loadTargetService, loadTargetDeployment]
  );

  useEffect(() => {
    activeIncidentIdRef.current = id;
    commentSubmitInFlightRef.current = false;
    assignSubmitInFlightRef.current = false;
    setPendingStatusTarget(null);
    setIsEditModalOpen(false);
    setIsAssignModalOpen(false);
    setIsLinkDeploymentModalOpen(false);
    setKnownDevelopersById({});
    setAssignError('');
    setIsSubmittingAssign(false);
    setSuccessMessage('');
    setCommentMessage('');
    setCommentError('');
    setIsSubmittingComment(false);
    setIncident(null);
    setLoadError(null);
    setServiceState(INITIAL_SUBRESOURCE_STATE);
    setDeploymentState(INITIAL_SUBRESOURCE_STATE);

    loadIncidentDetails(id, { background: false });

    return () => {
      if (incidentControllerRef.current) {
        incidentControllerRef.current.abort();
      }
      if (serviceControllerRef.current) {
        serviceControllerRef.current.abort();
      }
      if (deploymentControllerRef.current) {
        deploymentControllerRef.current.abort();
      }
    };
  }, [id, loadIncidentDetails]);

  const resolvedService = serviceState.data;
  const resolvedDeployment =
    deploymentState.data &&
    incident?.deployment &&
    String(deploymentState.data.id) === String(incident.deployment)
      ? deploymentState.data
      : null;
  const timelineEntries = Array.isArray(incident?.timeline)
    ? incident.timeline
    : [];

  const isAdmin = user?.role === 'admin';
  const isDeveloper = user?.role === 'developer';
  const isOwningDeveloper = Boolean(
    isDeveloper &&
      user?.id &&
      resolvedService?.owner &&
      String(resolvedService.owner) === String(user.id)
  );
  const isCheckingDevOwnership = Boolean(
    isDeveloper && serviceState.isLoading
  );
  const handleDevelopersLoaded = useCallback((developers) => {
    setKnownDevelopersById((prev) => {
      const next = { ...prev };
      for (const dev of developers || []) {
        if (dev?.id) {
          next[String(dev.id)] = dev;
        }
      }
      return next;
    });
  }, []);

  const canManageStatus = Boolean(incident) && (isAdmin || isOwningDeveloper);
  const canEditIncident = Boolean(incident) && (isAdmin || isOwningDeveloper);
  const canAssignAsAdmin = Boolean(incident) && isAdmin;
  const canSelfManageAssignee =
    Boolean(incident) && !isAdmin && isOwningDeveloper;
  const canAddComment = Boolean(incident) && (isAdmin || isOwningDeveloper);
  const canLinkDeployment = Boolean(incident) && (isAdmin || isOwningDeveloper);
  const resolvedAssigneeDev =
    incident?.assignedTo && knownDevelopersById[String(incident.assignedTo)]
      ? knownDevelopersById[String(incident.assignedTo)]
      : null;
  const isTerminal = incident?.status === 'closed';
  const availableStatusActions = incident?.status
    ? INCIDENT_STATUS_ACTIONS[incident.status] || []
    : [];

  const isSelfReporter = Boolean(
    user?.id &&
      incident?.reportedBy &&
      String(incident.reportedBy) === String(user.id)
  );
  const isSelfAssignee = Boolean(
    user?.id &&
      incident?.assignedTo &&
      String(incident.assignedTo) === String(user.id)
  );

  function renderErrorScreen() {
    const status = loadError?.status;
    let heading = 'Unable to load incident details';
    let description = loadError?.message || 'An unexpected error occurred.';
    let showRetry = true;

    if (status === 400) {
      heading = 'Invalid incident ID';
      description =
        'The requested incident identifier is not a valid 24-character ID.';
      showRetry = false;
    } else if (status === 403) {
      heading = 'Access denied';
      description =
        loadError?.message ||
        'You do not have permission to view this incident.';
      showRetry = false;
    } else if (status === 404) {
      heading = 'Incident not found';
      description =
        'This incident does not exist or is not accessible with your account permissions.';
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
          <Link to="/incidents" className="btn btn-secondary btn-sm">
            <ArrowLeft size={15} aria-hidden="true" />
            <span>Back to Incidents</span>
          </Link>
          {showRetry && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => loadIncidentDetails(id, { background: false })}
            >
              Retry
            </button>
          )}
        </div>
      </section>
    );
  }

  function renderTimelineDetails(entry) {
    const meta =
      entry?.metadata && typeof entry.metadata === 'object'
        ? entry.metadata
        : null;

    return (
      <>
        {(entry.previousStatus || entry.newStatus) && (
          <div className="timeline-transition-row">
            {entry.previousStatus && (
              <StatusBadge value={entry.previousStatus} />
            )}
            {entry.previousStatus && entry.newStatus && (
              <ArrowRight
                size={14}
                className="timeline-arrow-icon"
                aria-hidden="true"
              />
            )}
            {entry.newStatus && <StatusBadge value={entry.newStatus} />}
          </div>
        )}

        {entry.eventType === 'severity_change' &&
          meta?.previousSeverity &&
          meta?.newSeverity && (
            <div className="timeline-transition-row">
              <StatusBadge value={meta.previousSeverity} />
              <ArrowRight
                size={14}
                className="timeline-arrow-icon"
                aria-hidden="true"
              />
              <StatusBadge value={meta.newSeverity} />
            </div>
          )}

        {entry.eventType === 'created' && meta?.severity && (
          <div className="timeline-transition-row">
            <StatusBadge value={meta.severity} prefix="Severity" />
          </div>
        )}

        <p
          className={`timeline-entry-message ${entry.eventType === 'comment' ? 'timeline-comment-box' : ''}`}
        >
          {entry.message}
        </p>

        {entry.eventType === 'assignment' &&
          meta &&
          Object.prototype.hasOwnProperty.call(meta, 'newAssignedTo') && (
            <div className="timeline-meta-chips">
              <span className="timeline-meta-label">Assignee:</span>
              {meta.newAssignedTo ? (
                <span
                  className={`owner-tag ${user?.id && String(meta.newAssignedTo) === String(user.id) ? 'owner-tag-self' : ''}`}
                >
                  {formatOwnerDisplay(meta.newAssignedTo, user?.id)}
                </span>
              ) : (
                <span className="detail-empty-val">Unassigned</span>
              )}
            </div>
          )}

        {entry.eventType === 'deployment_linked' && meta?.deploymentId && (
          <div className="timeline-meta-chips">
            <Link
              to={`/deployments/${meta.deploymentId}`}
              className="incident-deployment-pill"
            >
              {meta.version
                ? `Deployment ${meta.version}`
                : `Deployment ${formatShortId(meta.deploymentId)}`}
            </Link>
          </div>
        )}
      </>
    );
  }

  async function handleDeveloperAssignment(nextAssignee) {
    if (
      !canSelfManageAssignee ||
      !incident?.id ||
      assignSubmitInFlightRef.current ||
      isSubmittingAssign
    ) {
      return;
    }

    const currentAssignee = incident.assignedTo
      ? String(incident.assignedTo)
      : null;
    if (nextAssignee === currentAssignee) {
      return;
    }

    const targetIncidentId = id;
    assignSubmitInFlightRef.current = true;
    setIsSubmittingAssign(true);
    setAssignError('');
    setSuccessMessage('');

    try {
      const response = await updateIncident(incident.id, {
        assignedTo: nextAssignee,
      });

      if (activeIncidentIdRef.current !== targetIncidentId) {
        return;
      }

      const updated = response?.data || null;
      setIncident((prev) =>
        prev
          ? { ...prev, ...(updated || { assignedTo: nextAssignee }) }
          : updated
      );
      setSuccessMessage(
        nextAssignee === null
          ? 'Incident unassigned successfully.'
          : 'Incident assigned to you.'
      );
      loadIncidentDetails(targetIncidentId, { background: true });
    } catch (err) {
      if (activeIncidentIdRef.current !== targetIncidentId) {
        return;
      }

      const parsed = extractApiError(
        err,
        'Unable to update incident assignee. Please try again.'
      );
      setAssignError(parsed.fieldErrors?.assignedTo || parsed.message);
    } finally {
      if (activeIncidentIdRef.current === targetIncidentId) {
        assignSubmitInFlightRef.current = false;
        setIsSubmittingAssign(false);
      }
    }
  }

  async function handleCommentSubmit(event) {
    event.preventDefault();

    if (!canAddComment || !incident?.id || commentSubmitInFlightRef.current) {
      return;
    }

    const trimmed = commentMessage.trim();
    if (!trimmed) {
      setCommentError('Comment message cannot be empty.');
      commentTextareaRef.current?.focus();
      return;
    }

    if (trimmed.length > 2000) {
      setCommentError('Comment message cannot exceed 2000 characters.');
      commentTextareaRef.current?.focus();
      return;
    }

    const targetIncidentId = id;
    commentSubmitInFlightRef.current = true;
    setIsSubmittingComment(true);
    setCommentError('');
    setSuccessMessage('');

    try {
      await addIncidentComment(incident.id, { message: trimmed });

      if (activeIncidentIdRef.current !== targetIncidentId) {
        return;
      }

      setCommentMessage('');
      setCommentError('');
      setSuccessMessage('Comment added successfully.');
      loadIncidentDetails(targetIncidentId, { background: true });
    } catch (err) {
      if (activeIncidentIdRef.current !== targetIncidentId) {
        return;
      }

      const parsed = extractApiError(
        err,
        'Unable to add comment. Please try again.'
      );
      setCommentError(parsed.fieldErrors?.message || parsed.message);
    } finally {
      if (activeIncidentIdRef.current === targetIncidentId) {
        commentSubmitInFlightRef.current = false;
        setIsSubmittingComment(false);
      }
    }
  }

  const pageTitle = incident ? incident.title : 'Incident Details';
  const pageSubtitle = incident
    ? `${resolvedService?.name ? `${resolvedService.name} · ` : ''}${formatLabel(incident.severity)} severity`
    : 'Inspecting incident record and chronological timeline';

  return (
    <DashboardLayout
      title={pageTitle}
      subtitle={pageSubtitle}
      headerActions={
        <div className="services-header-actions">
          <Link to="/incidents" className="btn btn-secondary btn-sm">
            <ArrowLeft size={14} aria-hidden="true" />
            <span>Incidents</span>
          </Link>

          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() =>
              loadIncidentDetails(id, { background: Boolean(incident) })
            }
            disabled={isLoading || isRefreshing}
            aria-label="Refresh incident details"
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
        <Link to="/incidents" className="detail-back-link">
          <ArrowLeft size={15} aria-hidden="true" />
          <span>Back to Incidents</span>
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
          aria-label="Loading incident details"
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

      {!isLoading && loadError && !incident && renderErrorScreen()}

      {!isLoading && incident && (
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
                onClick={() => loadIncidentDetails(id, { background: true })}
              >
                Retry
              </button>
            </div>
          )}

          {resolvedService && resolvedService.isActive === false && (
            <div className="info-banner info-banner-warning" role="note">
              <Info size={18} className="info-banner-icon" aria-hidden="true" />
              <div className="info-banner-body">
                <strong>Target service is inactive</strong>
                <p>
                  This incident belongs to an inactive service. Historical
                  details, timeline entries, and allowed incident status
                  transitions remain available.
                </p>
              </div>
            </div>
          )}

          {/* Overview Card */}
          <section
            ref={overviewSectionRef}
            tabIndex={-1}
            className="panel-card panel-card-focusable"
            aria-label="Incident overview"
          >
            <header className="detail-card-header">
              <div className="detail-identity">
                <div className="detail-title-row">
                  <h2 className="detail-service-name">{incident.title}</h2>
                  <div className="activity-badges">
                    <StatusBadge value={incident.severity} />
                    <StatusBadge value={incident.status} />
                  </div>
                </div>
                <p className="detail-description">
                  {incident.description?.trim()
                    ? incident.description
                    : 'No incident description provided.'}
                </p>
              </div>

              {canEditIncident && (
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
                    <span>Edit Incident</span>
                  </button>
                </div>
              )}
            </header>

            {incident.resolutionSummary?.trim() && (
              <div className="incident-resolution-box" role="note">
                <div className="incident-resolution-heading">
                  <CheckCircle2
                    size={16}
                    className="incident-resolution-icon"
                    aria-hidden="true"
                  />
                  <strong>Resolution Summary</strong>
                </div>
                <p className="incident-resolution-text">
                  {incident.resolutionSummary}
                </p>
              </div>
            )}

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
                        <StatusBadge value={resolvedService.environment} />
                        {!resolvedService.isActive && (
                          <span className="service-inactive-note">
                            Inactive
                          </span>
                        )}
                      </>
                    ) : (
                      <>
                        <span className="detail-empty-val">
                          {incident.service
                            ? `Service (${formatShortId(incident.service)})`
                            : 'Service unavailable'}
                        </span>
                        {serviceState.error && incident.service && (
                          <button
                            type="button"
                            className="inline-filter-link"
                            onClick={() => loadTargetService(incident.service)}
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
                <dt className="detail-meta-label">Linked Deployment</dt>
                <dd className="detail-meta-value">
                  <div className="incident-linked-deployment-wrap">
                    {!incident.deployment ? (
                      <span className="detail-empty-val">None linked</span>
                    ) : deploymentState.isLoading && !resolvedDeployment ? (
                      <span className="detail-empty-val">
                        Loading deployment...
                      </span>
                    ) : resolvedDeployment ? (
                      <div className="deployment-service-cell">
                        <Link
                          to={`/deployments/${resolvedDeployment.id}`}
                          className="service-name-link"
                        >
                          {resolvedDeployment.version}
                        </Link>
                        <StatusBadge value={resolvedDeployment.status} />
                        <span className="activity-code">
                          <GitCommit size={12} aria-hidden="true" />
                          <span>
                            {formatShortSha(resolvedDeployment.commitSha)}
                          </span>
                        </span>
                      </div>
                    ) : (
                      <div className="deployment-service-cell">
                        <Link
                          to={`/deployments/${incident.deployment}`}
                          className="service-name-link"
                        >
                          Deployment {formatShortId(incident.deployment)}
                        </Link>
                        {deploymentState.error && (
                          <button
                            type="button"
                            className="inline-filter-link"
                            onClick={() =>
                              loadTargetDeployment(incident.deployment)
                            }
                          >
                            Retry
                          </button>
                        )}
                      </div>
                    )}

                    {canLinkDeployment && (
                      <button
                        ref={linkDeploymentTriggerRef}
                        type="button"
                        className="btn btn-secondary btn-xs"
                        onClick={() => {
                          setSuccessMessage('');
                          setIsLinkDeploymentModalOpen(true);
                        }}
                      >
                        <Link2 size={13} aria-hidden="true" />
                        <span>
                          {incident.deployment
                            ? 'Change Deployment'
                            : 'Link Deployment'}
                        </span>
                      </button>
                    )}
                  </div>
                </dd>
              </div>

              <div className="detail-meta-item">
                <dt className="detail-meta-label">Assigned Developer</dt>
                <dd className="detail-meta-value">
                  <div className="incident-linked-deployment-wrap">
                    {incident.assignedTo ? (
                      resolvedAssigneeDev ? (
                        <span className="incident-assignee-identity">
                          <strong>{resolvedAssigneeDev.name}</strong>{' '}
                          <span className="incident-assignee-email">
                            ({resolvedAssigneeDev.email})
                          </span>
                        </span>
                      ) : (
                        <span
                          className={`owner-tag ${isSelfAssignee ? 'owner-tag-self' : ''}`}
                        >
                          {formatOwnerDisplay(incident.assignedTo, user?.id)}
                        </span>
                      )
                    ) : (
                      <span className="detail-empty-val">Unassigned</span>
                    )}

                    {canAssignAsAdmin && (
                      <button
                        ref={assignTriggerRef}
                        type="button"
                        className="btn btn-secondary btn-xs"
                        onClick={() => {
                          setSuccessMessage('');
                          setAssignError('');
                          setIsAssignModalOpen(true);
                        }}
                      >
                        <UserCheck size={13} aria-hidden="true" />
                        <span>Change Assignee</span>
                      </button>
                    )}

                    {canSelfManageAssignee && (
                      <div className="incident-assignee-actions">
                        {!isSelfAssignee && user?.id && (
                          <button
                            type="button"
                            className="btn btn-secondary btn-xs"
                            onClick={() =>
                              handleDeveloperAssignment(String(user.id))
                            }
                            disabled={isSubmittingAssign}
                          >
                            {isSubmittingAssign ? (
                              <>
                                <Loader2
                                  size={13}
                                  className="icon-spin"
                                  aria-hidden="true"
                                />
                                <span>Updating...</span>
                              </>
                            ) : (
                              <>
                                <UserCheck size={13} aria-hidden="true" />
                                <span>Assign to me</span>
                              </>
                            )}
                          </button>
                        )}

                        {Boolean(incident.assignedTo) && (
                          <button
                            type="button"
                            className="btn btn-secondary btn-xs"
                            onClick={() => handleDeveloperAssignment(null)}
                            disabled={isSubmittingAssign}
                          >
                            {isSubmittingAssign ? (
                              <>
                                <Loader2
                                  size={13}
                                  className="icon-spin"
                                  aria-hidden="true"
                                />
                                <span>Updating...</span>
                              </>
                            ) : (
                              <>
                                <X size={13} aria-hidden="true" />
                                <span>Unassign</span>
                              </>
                            )}
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {assignError && (
                    <p
                      className="form-error incident-assignee-error"
                      role="alert"
                    >
                      {assignError}
                    </p>
                  )}
                </dd>
              </div>

              <div className="detail-meta-item">
                <dt className="detail-meta-label">Reported By</dt>
                <dd className="detail-meta-value">
                  {incident.reportedBy ? (
                    <span
                      className={`owner-tag ${isSelfReporter ? 'owner-tag-self' : ''}`}
                    >
                      {formatOwnerDisplay(incident.reportedBy, user?.id)}
                    </span>
                  ) : (
                    <span className="detail-empty-val">Unknown</span>
                  )}
                </dd>
              </div>

              <div className="detail-meta-item">
                <dt className="detail-meta-label">Incident ID</dt>
                <dd className="detail-meta-value detail-mono">{incident.id}</dd>
              </div>

              <div className="detail-meta-item">
                <dt className="detail-meta-label">Started</dt>
                <dd className="detail-meta-value">
                  {incident.startedAt ? (
                    <time dateTime={incident.startedAt}>
                      {formatDateTime(incident.startedAt)}
                    </time>
                  ) : (
                    <span className="detail-empty-val">Not started</span>
                  )}
                </dd>
              </div>

              <div className="detail-meta-item">
                <dt className="detail-meta-label">Created</dt>
                <dd className="detail-meta-value">
                  {incident.createdAt ? (
                    <time dateTime={incident.createdAt}>
                      {formatDateTime(incident.createdAt)}
                    </time>
                  ) : (
                    <span className="detail-empty-val">—</span>
                  )}
                </dd>
              </div>

              <div className="detail-meta-item">
                <dt className="detail-meta-label">Last Updated</dt>
                <dd className="detail-meta-value">
                  {incident.updatedAt ? (
                    <time dateTime={incident.updatedAt}>
                      {formatDateTime(incident.updatedAt)}
                    </time>
                  ) : (
                    <span className="detail-empty-val">—</span>
                  )}
                </dd>
              </div>

              {incident.resolvedAt && (
                <div className="detail-meta-item">
                  <dt className="detail-meta-label">Resolved</dt>
                  <dd className="detail-meta-value">
                    <time dateTime={incident.resolvedAt}>
                      {formatDateTime(incident.resolvedAt)}
                    </time>
                  </dd>
                </div>
              )}
            </dl>
          </section>

          {/* Status Lifecycle Card */}
          <section
            ref={lifecycleSectionRef}
            tabIndex={-1}
            className="panel-card panel-card-focusable"
            aria-label="Incident status lifecycle"
          >
            <header className="panel-header">
              <div>
                <h2 className="panel-title">Status Lifecycle</h2>
                <p className="panel-subtitle">
                  {isTerminal
                    ? 'This incident has reached a terminal closed state.'
                    : canManageStatus
                      ? 'Transition incident status using allowed workflow actions.'
                      : 'Read-only status view.'}
                </p>
              </div>
              <StatusBadge value={incident.status} />
            </header>

            {isTerminal ? (
              <p className="lifecycle-terminal-note">
                Status is terminal (<StatusBadge value={incident.status} />). No
                further transitions are permitted.
              </p>
            ) : user?.role === 'viewer' ? (
              <p className="lifecycle-terminal-note">
                Viewer accounts have read-only access and cannot change incident
                status.
              </p>
            ) : isCheckingDevOwnership ? (
              <p className="lifecycle-terminal-note">
                Verifying service ownership permissions...
              </p>
            ) : isDeveloper && serviceState.error ? (
              <p className="lifecycle-terminal-note">
                Unable to verify service ownership. Retry loading service
                details to check status transition permissions.
              </p>
            ) : !canManageStatus ? (
              <p className="lifecycle-terminal-note">
                Only Admins or the service owner can transition incident status.
              </p>
            ) : availableStatusActions.length === 0 ? (
              <p className="lifecycle-terminal-note">
                No transitions are available for the current status.
              </p>
            ) : (
              <div className="lifecycle-actions-wrap">
                {availableStatusActions.map((action) => (
                  <button
                    key={action.targetStatus}
                    type="button"
                    className={`btn ${action.variant} btn-sm`}
                    onClick={(event) => {
                      lifecycleTriggerRef.current = event.currentTarget;
                      setSuccessMessage('');
                      setPendingStatusTarget(action.targetStatus);
                    }}
                  >
                    <span>{action.label}</span>
                  </button>
                ))}
              </div>
            )}
          </section>

          {/* Chronological Incident Timeline */}
          <section className="panel-card" aria-label="Incident timeline">
            <header className="panel-header">
              <div>
                <h2 className="panel-title">Incident Timeline</h2>
                <p className="panel-subtitle">
                  {canAddComment
                    ? 'Chronological history of incident events and comments.'
                    : 'Chronological history of incident events (read-only).'}
                </p>
              </div>
              <span className="badge badge-neutral">
                {timelineEntries.length}{' '}
                {timelineEntries.length === 1 ? 'event' : 'events'}
              </span>
            </header>

            {timelineEntries.length >= MAX_TIMELINE_ENTRIES && (
              <div className="info-banner info-banner-info timeline-cap-banner" role="note">
                <Info
                  size={17}
                  className="info-banner-icon"
                  aria-hidden="true"
                />
                <div className="info-banner-body">
                  <p>
                    Displaying up to the first {MAX_TIMELINE_ENTRIES} chronological
                    timeline events returned by the API.
                  </p>
                </div>
              </div>
            )}

            {timelineEntries.length === 0 ? (
              <div className="empty-state">
                <AlertTriangle
                  size={24}
                  className="empty-icon"
                  aria-hidden="true"
                />
                <p className="empty-title">No timeline events recorded</p>
                <p className="empty-subtitle">
                  No timeline entries were returned for this incident.
                </p>
              </div>
            ) : (
              <ol className="incident-timeline" aria-label="Chronological events">
                {timelineEntries.map((entry, index) => {
                  const meta = getTimelineEventMeta(entry.eventType);
                  const EventIcon = meta.Icon;
                  const isSelfAuthor = Boolean(
                    user?.id &&
                      entry.author &&
                      String(entry.author) === String(user.id)
                  );

                  return (
                    <li
                      key={entry.id || `${entry.eventType}-${index}`}
                      className="incident-timeline-item"
                    >
                      <span
                        className={`timeline-marker timeline-marker-${meta.tone}`}
                        aria-hidden="true"
                      >
                        <EventIcon size={15} />
                      </span>

                      <div className="timeline-card">
                        <div className="timeline-card-header">
                          <div className="timeline-event-title-wrap">
                            <span
                              className={`badge badge-${meta.tone}`}
                            >
                              {meta.label}
                            </span>
                            <span className="timeline-author">
                              By{' '}
                              {entry.author ? (
                                <span
                                  className={`owner-tag ${isSelfAuthor ? 'owner-tag-self' : ''}`}
                                >
                                  {formatOwnerDisplay(entry.author, user?.id)}
                                </span>
                              ) : (
                                <span className="detail-empty-val">
                                  System / Unknown
                                </span>
                              )}
                            </span>
                          </div>

                          {entry.createdAt && (
                            <time
                              dateTime={entry.createdAt}
                              className="timeline-timestamp"
                            >
                              {formatDateTime(entry.createdAt)}
                            </time>
                          )}
                        </div>

                        <div className="timeline-card-body">
                          {renderTimelineDetails(entry)}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}

            {canAddComment && (
              <form
                className="incident-comment-form"
                onSubmit={handleCommentSubmit}
                noValidate
              >
                <div className="form-field">
                  <div className="incident-comment-label-row">
                    <label htmlFor="incident-comment-input" className="form-label">
                      Add Comment
                    </label>
                    <span className="form-hint">
                      {commentMessage.trim().length} / 2000
                    </span>
                  </div>

                  {commentError && (
                    <div
                      id="incident-comment-error"
                      className="alert alert-error incident-comment-alert"
                      role="alert"
                    >
                      <AlertCircle
                        size={16}
                        aria-hidden="true"
                        className="alert-icon"
                      />
                      <span>{commentError}</span>
                    </div>
                  )}

                  <textarea
                    ref={commentTextareaRef}
                    id="incident-comment-input"
                    name="message"
                    rows={3}
                    maxLength={2000}
                    className={`form-input form-textarea ${commentError ? 'form-input-error' : ''}`}
                    placeholder="Share investigation updates, root-cause findings, or next steps..."
                    value={commentMessage}
                    onChange={(event) => {
                      setCommentMessage(event.target.value);
                      if (commentError && event.target.value.trim()) {
                        setCommentError('');
                      }
                    }}
                    aria-invalid={Boolean(commentError)}
                    aria-describedby={
                      commentError
                        ? 'incident-comment-error'
                        : 'incident-comment-hint'
                    }
                    disabled={isSubmittingComment}
                  />

                  <div className="incident-comment-footer">
                    <p id="incident-comment-hint" className="form-hint">
                      Appends a comment entry to the incident timeline.
                    </p>
                    <button
                      type="submit"
                      className="btn btn-primary btn-sm"
                      disabled={isSubmittingComment}
                    >
                      {isSubmittingComment ? (
                        <>
                          <Loader2
                            size={15}
                            className="icon-spin"
                            aria-hidden="true"
                          />
                          <span>Adding Comment...</span>
                        </>
                      ) : (
                        <>
                          <MessageSquare size={15} aria-hidden="true" />
                          <span>Add Comment</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </form>
            )}
          </section>
        </div>
      )}

      {canManageStatus && (
        <IncidentStatusModal
          isOpen={Boolean(pendingStatusTarget)}
          incident={incident}
          targetStatus={pendingStatusTarget}
          onClose={() => setPendingStatusTarget(null)}
          onSuccess={(updatedIncident, targetStatus) => {
            setPendingStatusTarget(null);
            if (updatedIncident) {
              setIncident((prev) =>
                prev ? { ...prev, ...updatedIncident } : updatedIncident
              );
            }
            setSuccessMessage(
              `Incident status updated to ${formatLabel(updatedIncident?.status || targetStatus)}.`
            );
            loadIncidentDetails(id, { background: true });
          }}
          canManageStatus={canManageStatus}
          returnFocusRef={lifecycleTriggerRef}
          fallbackFocusRef={lifecycleSectionRef}
        />
      )}

      {canEditIncident && (
        <IncidentEditModal
          isOpen={isEditModalOpen}
          incident={incident}
          onClose={() => setIsEditModalOpen(false)}
          onSuccess={(updatedIncident) => {
            setIsEditModalOpen(false);
            if (updatedIncident) {
              setIncident((prev) =>
                prev ? { ...prev, ...updatedIncident } : updatedIncident
              );
            }
            setSuccessMessage('Incident updated successfully.');
            loadIncidentDetails(id, { background: true });
          }}
          canEditIncident={canEditIncident}
          returnFocusRef={editTriggerRef}
          fallbackFocusRef={overviewSectionRef}
        />
      )}

      {canAssignAsAdmin && (
        <IncidentAssignModal
          isOpen={isAssignModalOpen}
          incident={incident}
          onClose={() => setIsAssignModalOpen(false)}
          onDevelopersLoaded={handleDevelopersLoaded}
          onSuccess={(updatedIncident, nextAssignee, selectedDeveloper) => {
            setIsAssignModalOpen(false);
            setAssignError('');
            if (selectedDeveloper?.id) {
              setKnownDevelopersById((prev) => ({
                ...prev,
                [String(selectedDeveloper.id)]: selectedDeveloper,
              }));
            }
            if (updatedIncident) {
              setIncident((prev) =>
                prev ? { ...prev, ...updatedIncident } : updatedIncident
              );
            } else {
              setIncident((prev) =>
                prev ? { ...prev, assignedTo: nextAssignee } : prev
              );
            }

            setSuccessMessage(
              nextAssignee === null
                ? 'Incident unassigned successfully.'
                : selectedDeveloper?.name
                  ? `Incident assigned to ${selectedDeveloper.name}.`
                  : 'Incident assignee updated successfully.'
            );
            loadIncidentDetails(id, { background: true });
          }}
          isAdmin={isAdmin}
          returnFocusRef={assignTriggerRef}
          fallbackFocusRef={overviewSectionRef}
        />
      )}

      {canLinkDeployment && (
        <IncidentLinkDeploymentModal
          isOpen={isLinkDeploymentModalOpen}
          incident={incident}
          service={resolvedService}
          onClose={() => setIsLinkDeploymentModalOpen(false)}
          onSuccess={(updatedIncident, linkedDep, wasReplacing) => {
            setIsLinkDeploymentModalOpen(false);
            if (deploymentControllerRef.current) {
              deploymentControllerRef.current.abort();
              deploymentControllerRef.current = null;
            }
            deploymentRequestIdRef.current += 1;

            const nextDeploymentId =
              updatedIncident?.deployment ?? linkedDep?.id ?? null;
            if (
              linkedDep?.id &&
              nextDeploymentId &&
              String(linkedDep.id) === String(nextDeploymentId)
            ) {
              setDeploymentState({
                data: linkedDep,
                isLoading: false,
                error: null,
              });
            } else {
              setDeploymentState(INITIAL_SUBRESOURCE_STATE);
            }

            if (updatedIncident) {
              setIncident((prev) =>
                prev ? { ...prev, ...updatedIncident } : updatedIncident
              );
            } else if (linkedDep?.id) {
              setIncident((prev) =>
                prev ? { ...prev, deployment: String(linkedDep.id) } : prev
              );
            }

            const versionLabel = linkedDep?.version
              ? ` (${linkedDep.version})`
              : '';
            setSuccessMessage(
              wasReplacing
                ? `Linked deployment updated${versionLabel}.`
                : `Deployment linked to incident${versionLabel}.`
            );
            loadIncidentDetails(id, { background: true });
          }}
          canLinkDeployment={canLinkDeployment}
          returnFocusRef={linkDeploymentTriggerRef}
          fallbackFocusRef={overviewSectionRef}
        />
      )}
    </DashboardLayout>
  );
}

export default IncidentDetailPage;
