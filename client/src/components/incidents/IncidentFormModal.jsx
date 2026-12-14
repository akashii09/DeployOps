import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import axios from 'axios';
import { AlertCircle, Info, Loader2, X } from 'lucide-react';
import StatusBadge from '../StatusBadge';
import { listDeployments } from '../../services/deploymentService';
import { createIncident } from '../../services/incidentService';
import { extractApiError } from '../../utils/apiHelpers';
import { INCIDENT_SEVERITIES } from '../../utils/constants';
import { formatLabel, formatShortSha } from '../../utils/formatters';

const OBJECT_ID_REGEX = /^[a-fA-F0-9]{24}$/;

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const INITIAL_VALUES = {
  title: '',
  service: '',
  severity: 'medium',
  deployment: '',
  description: '',
};

const INITIAL_DEPLOYMENTS_STATE = Object.freeze({
  items: [],
  isLoading: false,
  error: '',
});

function IncidentFormModal({
  isOpen,
  onClose,
  onSuccess,
  currentUserRole,
  currentUserId,
  services = [],
  servicesLoading = false,
  servicesError = null,
  onRetryServices,
  returnFocusRef,
  fallbackFocusRef,
}) {
  const isAdmin = currentUserRole === 'admin';
  const canCreate = isAdmin || currentUserRole === 'developer';

  const eligibleServices = useMemo(() => {
    if (!canCreate) {
      return [];
    }
    return (services || []).filter((svc) => {
      if (!svc?.isActive) {
        return false;
      }
      if (isAdmin) {
        return true;
      }
      return Boolean(
        currentUserId && String(svc.owner) === String(currentUserId)
      );
    });
  }, [services, canCreate, isAdmin, currentUserId]);

  const [values, setValues] = useState(INITIAL_VALUES);
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [deploymentsState, setDeploymentsState] = useState(
    INITIAL_DEPLOYMENTS_STATE
  );

  const dialogRef = useRef(null);
  const titleInputRef = useRef(null);
  const wasOpenRef = useRef(false);
  const deploymentsControllerRef = useRef(null);
  const deploymentsRequestIdRef = useRef(0);

  const loadDeploymentsForService = useCallback(async (serviceId) => {
    if (deploymentsControllerRef.current) {
      deploymentsControllerRef.current.abort();
      deploymentsControllerRef.current = null;
    }

    const trimmedService = String(serviceId || '').trim();
    if (!OBJECT_ID_REGEX.test(trimmedService)) {
      deploymentsRequestIdRef.current += 1;
      setDeploymentsState(INITIAL_DEPLOYMENTS_STATE);
      return;
    }

    const controller = new AbortController();
    deploymentsControllerRef.current = controller;
    const requestId = ++deploymentsRequestIdRef.current;

    setDeploymentsState({
      items: [],
      isLoading: true,
      error: '',
    });

    try {
      const response = await listDeployments(
        {
          service: trimmedService,
          page: 1,
          limit: 100,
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

      const matching = (Array.isArray(response?.data) ? response.data : []).filter(
        (dep) => String(dep.service) === trimmedService
      );

      setDeploymentsState({
        items: matching,
        isLoading: false,
        error: '',
      });
    } catch (err) {
      if (
        axios.isCancel(err) ||
        err?.code === 'ERR_CANCELED' ||
        deploymentsRequestIdRef.current !== requestId
      ) {
        return;
      }

      const parsed = extractApiError(
        err,
        'Unable to load deployments for this service.'
      );
      setDeploymentsState({
        items: [],
        isLoading: false,
        error: parsed.message,
      });
    }
  }, []);

  useEffect(() => {
    if (isOpen && canCreate) {
      if (!wasOpenRef.current) {
        wasOpenRef.current = true;
        setValues(INITIAL_VALUES);
        setFieldErrors({});
        setFormError('');
        setIsSubmitting(false);
        setDeploymentsState(INITIAL_DEPLOYMENTS_STATE);

        const focusTimer = setTimeout(() => {
          titleInputRef.current?.focus();
        }, 0);

        const previousOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';

        return () => {
          clearTimeout(focusTimer);
          document.body.style.overflow = previousOverflow;
        };
      }

      const previousOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => {
        document.body.style.overflow = previousOverflow;
      };
    }

    if (wasOpenRef.current) {
      wasOpenRef.current = false;
      if (deploymentsControllerRef.current) {
        deploymentsControllerRef.current.abort();
        deploymentsControllerRef.current = null;
      }
      queueMicrotask(() => {
        if (returnFocusRef?.current?.isConnected) {
          returnFocusRef.current.focus();
        } else if (fallbackFocusRef?.current?.isConnected) {
          fallbackFocusRef.current.focus();
        }
      });
    }

    return undefined;
  }, [isOpen, canCreate, returnFocusRef, fallbackFocusRef]);

  useEffect(() => {
    return () => {
      if (deploymentsControllerRef.current) {
        deploymentsControllerRef.current.abort();
      }
    };
  }, []);

  useEffect(() => {
    if (!isOpen || !canCreate) {
      return undefined;
    }

    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        if (!isSubmitting) {
          event.preventDefault();
          onClose();
        }
        return;
      }

      if (event.key !== 'Tab' || !dialogRef.current) {
        return;
      }

      const focusable = Array.from(
        dialogRef.current.querySelectorAll(FOCUSABLE_SELECTOR)
      );
      if (focusable.length === 0) {
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, canCreate, isSubmitting, onClose]);

  if (!isOpen || !canCreate) {
    return null;
  }

  const selectedService =
    eligibleServices.find((svc) => String(svc.id) === String(values.service)) ||
    null;

  const noEligibleServices =
    !servicesLoading && !servicesError && eligibleServices.length === 0;

  function handleFieldChange(field, nextValue) {
    setValues((prev) => ({
      ...prev,
      [field]: nextValue,
    }));
    if (fieldErrors[field]) {
      setFieldErrors((prev) => ({
        ...prev,
        [field]: '',
      }));
    }
  }

  function handleServiceChange(nextServiceId) {
    setValues((prev) => ({
      ...prev,
      service: nextServiceId,
      deployment: '',
    }));
    setFieldErrors((prev) => ({
      ...prev,
      service: '',
      deployment: '',
    }));
    loadDeploymentsForService(nextServiceId);
  }

  function validateForm() {
    const errors = {};
    const trimmedTitle = values.title.trim();
    const trimmedDescription = values.description.trim();
    const trimmedService = values.service.trim();
    const trimmedDeployment = values.deployment.trim();

    if (!trimmedTitle) {
      errors.title = 'Incident title is required.';
    } else if (trimmedTitle.length < 5) {
      errors.title = 'Incident title must be at least 5 characters.';
    } else if (trimmedTitle.length > 150) {
      errors.title = 'Incident title cannot exceed 150 characters.';
    }

    if (!trimmedService) {
      errors.service = 'Please select an active service.';
    } else if (!OBJECT_ID_REGEX.test(trimmedService)) {
      errors.service = 'Selected service has an invalid identifier.';
    } else if (
      !eligibleServices.some((svc) => String(svc.id) === trimmedService)
    ) {
      errors.service =
        'Selected service is not active or not eligible for incident creation.';
    }

    if (!INCIDENT_SEVERITIES.includes(values.severity)) {
      errors.severity = 'Please select a valid incident severity.';
    }

    if (trimmedDeployment) {
      if (!OBJECT_ID_REGEX.test(trimmedDeployment)) {
        errors.deployment = 'Selected deployment has an invalid identifier.';
      } else if (
        !deploymentsState.items.some(
          (dep) =>
            String(dep.id) === trimmedDeployment &&
            String(dep.service) === trimmedService
        )
      ) {
        errors.deployment =
          'Selected deployment does not belong to the chosen service.';
      }
    }

    if (!trimmedDescription) {
      errors.description = 'Incident description is required.';
    } else if (trimmedDescription.length < 10) {
      errors.description =
        'Incident description must be at least 10 characters.';
    } else if (trimmedDescription.length > 3000) {
      errors.description =
        'Incident description cannot exceed 3000 characters.';
    }

    return errors;
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (
      isSubmitting ||
      servicesLoading ||
      Boolean(servicesError) ||
      noEligibleServices
    ) {
      return;
    }

    setFormError('');
    const validationErrors = validateForm();
    if (Object.keys(validationErrors).length > 0) {
      setFieldErrors(validationErrors);
      return;
    }

    setFieldErrors({});
    setIsSubmitting(true);

    const trimmedDeployment = values.deployment.trim();

    // Send only fields accepted by POST /api/incidents (.strict()).
    // status, reportedBy, startedAt, and timestamps are server-controlled.
    // Initial creation leaves assignedTo unset; post-creation assignment is handled on IncidentDetailPage.
    const payload = {
      title: values.title.trim(),
      description: values.description.trim(),
      service: values.service.trim(),
      severity: values.severity,
      ...(trimmedDeployment ? { deployment: trimmedDeployment } : {}),
    };

    try {
      const response = await createIncident(payload);
      onSuccess(response?.data);
    } catch (error) {
      const parsed = extractApiError(
        error,
        'Unable to create incident. Please try again.'
      );
      if (Object.keys(parsed.fieldErrors).length > 0) {
        setFieldErrors(parsed.fieldErrors);
      }
      setFormError(parsed.message);
    } finally {
      setIsSubmitting(false);
    }
  }

  function handleBackdropClick() {
    if (!isSubmitting) {
      onClose();
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          handleBackdropClick();
        }
      }}
    >
      <div
        ref={dialogRef}
        className="modal-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-incident-title"
        aria-describedby="create-incident-subtitle"
      >
        <header className="modal-header">
          <div>
            <h2 id="create-incident-title" className="modal-title">
              Report Incident
            </h2>
            <p id="create-incident-subtitle" className="modal-subtitle">
              Create a new open incident for an active service.
            </p>
          </div>

          <button
            type="button"
            className="modal-close-btn"
            aria-label="Close create incident modal"
            onClick={onClose}
            disabled={isSubmitting}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </header>

        <form className="modal-form" onSubmit={handleSubmit} noValidate>
          <div className="modal-body">
            {formError && (
              <div className="alert alert-error" role="alert">
                <AlertCircle
                  size={18}
                  aria-hidden="true"
                  className="alert-icon"
                />
                <span>{formError}</span>
              </div>
            )}

            {servicesError && (
              <div className="panel-error-box" role="alert">
                <div className="panel-error-content">
                  <AlertCircle
                    size={18}
                    className="dashboard-error-icon"
                    aria-hidden="true"
                  />
                  <span>
                    {servicesError.message ||
                      'Unable to load eligible active services.'}
                  </span>
                </div>
                {onRetryServices && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-xs"
                    onClick={onRetryServices}
                    disabled={servicesLoading || isSubmitting}
                  >
                    Retry
                  </button>
                )}
              </div>
            )}

            {noEligibleServices && (
              <div className="info-banner info-banner-warning" role="note">
                <Info
                  size={18}
                  className="info-banner-icon"
                  aria-hidden="true"
                />
                <div className="info-banner-body">
                  <strong>No eligible active services</strong>
                  <p>
                    {isAdmin
                      ? 'There are no active services in the catalog. Create or activate a service before reporting an incident.'
                      : 'You do not own any active services eligible for incident reporting.'}
                  </p>
                </div>
              </div>
            )}

            <div className="form-field">
              <label htmlFor="incident-title" className="form-label">
                Title <span className="required-mark">*</span>
              </label>
              <input
                ref={titleInputRef}
                id="incident-title"
                name="title"
                type="text"
                className={`form-input ${fieldErrors.title ? 'form-input-error' : ''}`}
                placeholder="e.g. Elevated 502 errors on checkout API"
                value={values.title}
                onChange={(e) => handleFieldChange('title', e.target.value)}
                aria-invalid={Boolean(fieldErrors.title)}
                aria-describedby={
                  fieldErrors.title
                    ? 'incident-title-error'
                    : 'incident-title-hint'
                }
                disabled={isSubmitting}
                maxLength={150}
                required
              />
              {fieldErrors.title ? (
                <p id="incident-title-error" className="form-error">
                  {fieldErrors.title}
                </p>
              ) : (
                <p id="incident-title-hint" className="form-hint">
                  5–150 characters summarizing the outage or issue.
                </p>
              )}
            </div>

            <div className="modal-grid">
              <div className="form-field">
                <label htmlFor="incident-service" className="form-label">
                  Service <span className="required-mark">*</span>
                </label>
                <select
                  id="incident-service"
                  name="service"
                  className={`form-select form-select-full ${fieldErrors.service ? 'form-input-error' : ''}`}
                  value={values.service}
                  onChange={(e) => handleServiceChange(e.target.value)}
                  aria-invalid={Boolean(fieldErrors.service)}
                  aria-describedby={
                    fieldErrors.service
                      ? 'incident-service-error'
                      : 'incident-service-hint'
                  }
                  disabled={
                    isSubmitting ||
                    servicesLoading ||
                    Boolean(servicesError) ||
                    noEligibleServices
                  }
                  required
                >
                  <option value="">
                    {servicesLoading
                      ? 'Loading active services...'
                      : 'Select an active service...'}
                  </option>
                  {eligibleServices.map((svc) => (
                    <option key={svc.id} value={svc.id}>
                      {svc.name} ({formatLabel(svc.environment)} · Active)
                    </option>
                  ))}
                </select>
                {fieldErrors.service ? (
                  <p id="incident-service-error" className="form-error">
                    {fieldErrors.service}
                  </p>
                ) : (
                  <p id="incident-service-hint" className="form-hint">
                    Only active services{' '}
                    {isAdmin ? 'in the catalog' : 'you own'} can receive new
                    incidents.
                  </p>
                )}
              </div>

              <div className="form-field">
                <label htmlFor="incident-severity" className="form-label">
                  Severity <span className="required-mark">*</span>
                </label>
                <select
                  id="incident-severity"
                  name="severity"
                  className={`form-select form-select-full ${fieldErrors.severity ? 'form-input-error' : ''}`}
                  value={values.severity}
                  onChange={(e) =>
                    handleFieldChange('severity', e.target.value)
                  }
                  aria-invalid={Boolean(fieldErrors.severity)}
                  aria-describedby={
                    fieldErrors.severity
                      ? 'incident-severity-error'
                      : 'incident-severity-hint'
                  }
                  disabled={isSubmitting}
                  required
                >
                  {INCIDENT_SEVERITIES.map((severity) => (
                    <option key={severity} value={severity}>
                      {formatLabel(severity)}
                    </option>
                  ))}
                </select>
                {fieldErrors.severity ? (
                  <p id="incident-severity-error" className="form-error">
                    {fieldErrors.severity}
                  </p>
                ) : (
                  <p id="incident-severity-hint" className="form-hint">
                    Initial status will be set to Open.
                  </p>
                )}
              </div>
            </div>

            {selectedService && (
              <div className="deployment-derived-box" role="note">
                <span className="deployment-derived-label">
                  Selected service:
                </span>
                <StatusBadge value={selectedService.environment} />
                <StatusBadge
                  value={selectedService.isActive ? 'active' : 'inactive'}
                />
                <span className="deployment-derived-note">
                  Reporter is assigned automatically to your account.
                </span>
              </div>
            )}

            <div className="form-field">
              <div className="control-label-row">
                <label htmlFor="incident-deployment" className="form-label">
                  Related Deployment
                </label>
                {values.service && deploymentsState.error && (
                  <button
                    type="button"
                    className="inline-filter-link"
                    onClick={() => loadDeploymentsForService(values.service)}
                    disabled={deploymentsState.isLoading || isSubmitting}
                  >
                    Retry deployments
                  </button>
                )}
              </div>
              <select
                id="incident-deployment"
                name="deployment"
                className={`form-select form-select-full ${fieldErrors.deployment ? 'form-input-error' : ''}`}
                value={values.deployment}
                onChange={(e) =>
                  handleFieldChange('deployment', e.target.value)
                }
                aria-invalid={Boolean(fieldErrors.deployment)}
                aria-describedby={
                  fieldErrors.deployment
                    ? 'incident-deployment-error'
                    : 'incident-deployment-hint'
                }
                disabled={
                  isSubmitting ||
                  !values.service ||
                  deploymentsState.isLoading
                }
              >
                <option value="">
                  {!values.service
                    ? 'Select a service first (optional)'
                    : deploymentsState.isLoading
                      ? 'Loading service deployments...'
                      : 'None (no deployment linked)'}
                </option>
                {deploymentsState.items.map((dep) => (
                  <option key={dep.id} value={dep.id}>
                    {dep.version} ({formatLabel(dep.status)} ·{' '}
                    {formatShortSha(dep.commitSha)})
                  </option>
                ))}
              </select>
              {fieldErrors.deployment ? (
                <p id="incident-deployment-error" className="form-error">
                  {fieldErrors.deployment}
                </p>
              ) : deploymentsState.error ? (
                <p id="incident-deployment-hint" className="form-error">
                  {deploymentsState.error} You can still create this incident
                  without linking a deployment.
                </p>
              ) : (
                <p id="incident-deployment-hint" className="form-hint">
                  Optional. Only deployments belonging to the selected service
                  are shown.
                </p>
              )}
            </div>

            <div className="form-field">
              <label htmlFor="incident-description" className="form-label">
                Description <span className="required-mark">*</span>
              </label>
              <textarea
                id="incident-description"
                name="description"
                rows={4}
                className={`form-input form-textarea ${fieldErrors.description ? 'form-input-error' : ''}`}
                placeholder="Describe symptoms, customer impact, error rates, and initial observations..."
                value={values.description}
                onChange={(e) =>
                  handleFieldChange('description', e.target.value)
                }
                aria-invalid={Boolean(fieldErrors.description)}
                aria-describedby={
                  fieldErrors.description
                    ? 'incident-description-error'
                    : 'incident-description-hint'
                }
                disabled={isSubmitting}
                maxLength={3000}
                required
              />
              {fieldErrors.description ? (
                <p id="incident-description-error" className="form-error">
                  {fieldErrors.description}
                </p>
              ) : (
                <p id="incident-description-hint" className="form-hint">
                  10–3000 characters. {values.description.trim().length} / 3000
                </p>
              )}
            </div>
          </div>

          <footer className="modal-footer">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={onClose}
              disabled={isSubmitting}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={
                isSubmitting ||
                servicesLoading ||
                Boolean(servicesError) ||
                noEligibleServices
              }
            >
              {isSubmitting ? (
                <>
                  <Loader2 size={15} className="icon-spin" aria-hidden="true" />
                  <span>Creating incident...</span>
                </>
              ) : (
                <span>Create Incident</span>
              )}
            </button>
          </footer>
        </form>
      </div>
    </div>
  );
}

export default IncidentFormModal;
