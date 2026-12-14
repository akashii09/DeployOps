import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import axios from 'axios';
import { AlertCircle, Info, Link2, Loader2, X } from 'lucide-react';
import StatusBadge from '../StatusBadge';
import { listDeployments } from '../../services/deploymentService';
import { linkDeployment } from '../../services/incidentService';
import { extractApiError } from '../../utils/apiHelpers';
import { formatDateTime, formatLabel, formatShortSha } from '../../utils/formatters';

const OBJECT_ID_REGEX = /^[a-fA-F0-9]{24}$/;
const MAX_DEPLOYMENT_PAGES = 10;

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const INITIAL_DEPLOYMENTS_STATE = Object.freeze({
  items: [],
  isLoading: false,
  error: '',
});

function IncidentLinkDeploymentModal({
  isOpen,
  incident,
  service = null,
  onClose,
  onSuccess,
  canLinkDeployment = false,
  returnFocusRef,
  fallbackFocusRef,
}) {
  const [selectedDeploymentId, setSelectedDeploymentId] = useState('');
  const [fieldError, setFieldError] = useState('');
  const [formError, setFormError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [deploymentsState, setDeploymentsState] = useState(
    INITIAL_DEPLOYMENTS_STATE
  );

  const dialogRef = useRef(null);
  const closeButtonRef = useRef(null);
  const selectRef = useRef(null);
  const wasOpenRef = useRef(false);
  const lastSessionKeyRef = useRef('');
  const shouldFocusSelectOnReadyRef = useRef(false);
  const controllerRef = useRef(null);
  const requestIdRef = useRef(0);
  const submitInFlightRef = useRef(false);
  const activeIncidentIdRef = useRef(incident?.id || '');

  const currentDeploymentId = incident?.deployment
    ? String(incident.deployment)
    : '';
  const isReplacing = Boolean(currentDeploymentId);

  const loadDeploymentsForService = useCallback(async (serviceId) => {
    if (controllerRef.current) {
      controllerRef.current.abort();
      controllerRef.current = null;
    }

    const trimmedService = String(serviceId || '').trim();
    if (!OBJECT_ID_REGEX.test(trimmedService)) {
      requestIdRef.current += 1;
      setDeploymentsState(INITIAL_DEPLOYMENTS_STATE);
      return;
    }

    const controller = new AbortController();
    controllerRef.current = controller;
    const requestId = ++requestIdRef.current;

    setDeploymentsState({
      items: [],
      isLoading: true,
      error: '',
    });

    try {
      const firstPage = await listDeployments(
        {
          service: trimmedService,
          page: 1,
          limit: 100,
          sortBy: 'createdAt',
          sortOrder: 'desc',
        },
        { signal: controller.signal }
      );

      const allDeployments = [
        ...(Array.isArray(firstPage?.data) ? firstPage.data : []),
      ];
      const totalPages = Math.min(
        MAX_DEPLOYMENT_PAGES,
        Number(firstPage?.pagination?.pages) || 1
      );

      if (totalPages > 1) {
        const pageRequests = [];
        for (let page = 2; page <= totalPages; page += 1) {
          pageRequests.push(
            listDeployments(
              {
                service: trimmedService,
                page,
                limit: 100,
                sortBy: 'createdAt',
                sortOrder: 'desc',
              },
              { signal: controller.signal }
            )
          );
        }
        const remainingPages = await Promise.all(pageRequests);
        for (const pageResult of remainingPages) {
          if (Array.isArray(pageResult?.data)) {
            allDeployments.push(...pageResult.data);
          }
        }
      }

      if (requestIdRef.current !== requestId || controller.signal.aborted) {
        return;
      }

      // Enforce client-side service matching strictly so deployments from other
      // services can never appear or be linked.
      const seenIds = new Set();
      const matching = [];
      for (const dep of allDeployments) {
        if (
          dep?.id &&
          String(dep.service) === trimmedService &&
          !seenIds.has(String(dep.id))
        ) {
          seenIds.add(String(dep.id));
          matching.push(dep);
        }
      }

      setDeploymentsState({
        items: matching,
        isLoading: false,
        error: '',
      });
    } catch (err) {
      if (
        axios.isCancel(err) ||
        err?.code === 'ERR_CANCELED' ||
        requestIdRef.current !== requestId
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
    activeIncidentIdRef.current = incident?.id ? String(incident.id) : '';
  }, [incident?.id]);

  useEffect(() => {
    const activeKey =
      isOpen && canLinkDeployment && incident?.id && incident?.service
        ? `${incident.id}:${incident.service}:${currentDeploymentId}`
        : '';

    if (isOpen && canLinkDeployment && incident?.id && incident?.service) {
      const isNewOpen = !wasOpenRef.current;
      const isChangedTarget = lastSessionKeyRef.current !== activeKey;
      let focusTimer = null;

      if (isNewOpen || isChangedTarget) {
        wasOpenRef.current = true;
        lastSessionKeyRef.current = activeKey;
        submitInFlightRef.current = false;
        shouldFocusSelectOnReadyRef.current = true;
        setSelectedDeploymentId(currentDeploymentId);
        setFieldError('');
        setFormError('');
        setIsSubmitting(false);
        loadDeploymentsForService(incident.service);

        focusTimer = setTimeout(() => {
          if (selectRef.current && !selectRef.current.disabled) {
            shouldFocusSelectOnReadyRef.current = false;
            selectRef.current.focus();
          } else {
            closeButtonRef.current?.focus();
          }
        }, 0);
      }

      const previousOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';

      return () => {
        if (focusTimer !== null) {
          clearTimeout(focusTimer);
        }
        document.body.style.overflow = previousOverflow;
      };
    }

    if (controllerRef.current) {
      controllerRef.current.abort();
      controllerRef.current = null;
    }

    if (wasOpenRef.current) {
      wasOpenRef.current = false;
      lastSessionKeyRef.current = '';
      submitInFlightRef.current = false;
      shouldFocusSelectOnReadyRef.current = false;
      queueMicrotask(() => {
        if (returnFocusRef?.current?.isConnected) {
          returnFocusRef.current.focus();
        } else if (fallbackFocusRef?.current?.isConnected) {
          fallbackFocusRef.current.focus();
        }
      });
    }

    return undefined;
  }, [
    isOpen,
    canLinkDeployment,
    incident?.id,
    incident?.service,
    currentDeploymentId,
    loadDeploymentsForService,
    returnFocusRef,
    fallbackFocusRef,
  ]);

  useEffect(() => {
    if (
      !isOpen ||
      !canLinkDeployment ||
      deploymentsState.isLoading ||
      deploymentsState.error ||
      deploymentsState.items.length === 0 ||
      !shouldFocusSelectOnReadyRef.current
    ) {
      return undefined;
    }

    shouldFocusSelectOnReadyRef.current = false;

    const active = document.activeElement;
    const isFocusStillOnInitialShell =
      !active ||
      active === document.body ||
      active === dialogRef.current ||
      active === closeButtonRef.current;

    if (!isFocusStillOnInitialShell) {
      return undefined;
    }

    const timer = setTimeout(() => {
      if (selectRef.current && !selectRef.current.disabled) {
        selectRef.current.focus();
      }
    }, 0);

    return () => clearTimeout(timer);
  }, [
    isOpen,
    canLinkDeployment,
    deploymentsState.isLoading,
    deploymentsState.error,
    deploymentsState.items.length,
  ]);

  useEffect(() => {
    if (!isOpen || !canLinkDeployment) {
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

      shouldFocusSelectOnReadyRef.current = false;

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
  }, [isOpen, canLinkDeployment, isSubmitting, onClose]);

  useEffect(() => {
    return () => {
      if (controllerRef.current) {
        controllerRef.current.abort();
      }
    };
  }, []);

  const selectedDeployment = useMemo(() => {
    if (!selectedDeploymentId) {
      return null;
    }
    return (
      deploymentsState.items.find(
        (dep) => String(dep.id) === String(selectedDeploymentId)
      ) || null
    );
  }, [deploymentsState.items, selectedDeploymentId]);

  if (!isOpen || !canLinkDeployment || !incident?.id || !incident?.service) {
    return null;
  }

  const noDeploymentsAvailable =
    !deploymentsState.isLoading &&
    !deploymentsState.error &&
    deploymentsState.items.length === 0;

  async function handleSubmit(event) {
    event.preventDefault();

    if (
      !canLinkDeployment ||
      !incident?.id ||
      submitInFlightRef.current ||
      isSubmitting ||
      deploymentsState.isLoading ||
      Boolean(deploymentsState.error) ||
      noDeploymentsAvailable
    ) {
      return;
    }

    const trimmedId = String(selectedDeploymentId || '').trim();
    if (!trimmedId) {
      setFieldError('Please select a deployment to link.');
      selectRef.current?.focus();
      return;
    }

    if (!OBJECT_ID_REGEX.test(trimmedId)) {
      setFieldError('Selected deployment identifier is invalid.');
      selectRef.current?.focus();
      return;
    }

    if (isReplacing && trimmedId === currentDeploymentId) {
      setFieldError('Select a different deployment to replace the current link.');
      selectRef.current?.focus();
      return;
    }

    const verifiedDeployment = deploymentsState.items.find(
      (dep) => String(dep.id) === trimmedId
    );
    if (
      !verifiedDeployment ||
      String(verifiedDeployment.service) !== String(incident.service)
    ) {
      setFieldError(
        'Selected deployment does not belong to this incident’s service.'
      );
      selectRef.current?.focus();
      return;
    }

    const targetIncidentId = String(incident.id);
    submitInFlightRef.current = true;
    setFieldError('');
    setFormError('');
    setIsSubmitting(true);

    try {
      const response = await linkDeployment(targetIncidentId, trimmedId);

      if (activeIncidentIdRef.current !== targetIncidentId) {
        return;
      }

      onSuccess(response?.data || null, verifiedDeployment, isReplacing);
    } catch (error) {
      if (activeIncidentIdRef.current !== targetIncidentId) {
        return;
      }

      const parsed = extractApiError(
        error,
        'Unable to link deployment to this incident. Please try again.'
      );
      if (parsed.fieldErrors?.deploymentId) {
        setFieldError(parsed.fieldErrors.deploymentId);
      }
      setFormError(parsed.message);
    } finally {
      if (activeIncidentIdRef.current === targetIncidentId) {
        submitInFlightRef.current = false;
        setIsSubmitting(false);
      }
    }
  }

  function handleBackdropClick() {
    if (!isSubmitting) {
      onClose();
    }
  }

  const submitLabel = isSubmitting
    ? isReplacing
      ? 'Updating Deployment...'
      : 'Linking Deployment...'
    : isReplacing
      ? 'Change Deployment'
      : 'Link Deployment';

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
        aria-labelledby="link-deployment-modal-title"
        aria-describedby="link-deployment-modal-subtitle"
        onMouseDown={() => {
          shouldFocusSelectOnReadyRef.current = false;
        }}
      >
        <header className="modal-header">
          <div>
            <h2 id="link-deployment-modal-title" className="modal-title">
              {isReplacing ? 'Change Linked Deployment' : 'Link Deployment'}
            </h2>
            <p id="link-deployment-modal-subtitle" className="modal-subtitle">
              {isReplacing
                ? 'Replace the deployment associated with this incident.'
                : 'Associate a deployment from this incident’s service.'}
            </p>
          </div>

          <button
            ref={closeButtonRef}
            type="button"
            className="modal-close-btn"
            aria-label="Close link deployment modal"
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

            <div className="deployment-derived-box" role="note">
              <span className="deployment-derived-label">Target service:</span>
              <strong>{service?.name || String(incident.service)}</strong>
              {service?.environment && (
                <StatusBadge value={service.environment} />
              )}
              {service && service.isActive === false && (
                <span className="service-inactive-note">Inactive</span>
              )}
            </div>

            {deploymentsState.error && (
              <div className="panel-error-box" role="alert">
                <div className="panel-error-content">
                  <AlertCircle
                    size={18}
                    className="dashboard-error-icon"
                    aria-hidden="true"
                  />
                  <span>{deploymentsState.error}</span>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary btn-xs"
                  onClick={() => loadDeploymentsForService(incident.service)}
                  disabled={deploymentsState.isLoading || isSubmitting}
                >
                  Retry
                </button>
              </div>
            )}

            {noDeploymentsAvailable && (
              <div className="info-banner info-banner-warning" role="note">
                <Info
                  size={18}
                  className="info-banner-icon"
                  aria-hidden="true"
                />
                <div className="info-banner-body">
                  <strong>No deployments found for this service</strong>
                  <p>
                    Only deployments belonging to this incident’s service can be
                    linked.
                  </p>
                </div>
              </div>
            )}

            <div className="form-field">
              <label htmlFor="link-deployment-select" className="form-label">
                Deployment <span className="required-mark">*</span>
              </label>
              <select
                ref={selectRef}
                id="link-deployment-select"
                name="deploymentId"
                className={`form-select form-select-full ${fieldError ? 'form-input-error' : ''}`}
                value={selectedDeploymentId}
                onChange={(event) => {
                  setSelectedDeploymentId(event.target.value);
                  if (fieldError) {
                    setFieldError('');
                  }
                  if (formError) {
                    setFormError('');
                  }
                }}
                aria-invalid={Boolean(fieldError)}
                aria-describedby={
                  fieldError ? 'link-deployment-error' : 'link-deployment-hint'
                }
                disabled={
                  isSubmitting ||
                  deploymentsState.isLoading ||
                  Boolean(deploymentsState.error) ||
                  noDeploymentsAvailable
                }
                required
              >
                <option value="">
                  {deploymentsState.isLoading
                    ? 'Loading service deployments...'
                    : 'Select a deployment...'}
                </option>
                {deploymentsState.items.map((dep) => {
                  const isCurrent =
                    currentDeploymentId &&
                    String(dep.id) === currentDeploymentId;
                  return (
                    <option key={dep.id} value={dep.id}>
                      {dep.version} ({formatLabel(dep.status)} ·{' '}
                      {formatShortSha(dep.commitSha)})
                      {isCurrent ? ' [Current]' : ''}
                    </option>
                  );
                })}
              </select>

              {fieldError ? (
                <p id="link-deployment-error" className="form-error">
                  {fieldError}
                </p>
              ) : (
                <p id="link-deployment-hint" className="form-hint">
                  Only deployments belonging to this service are listed.
                </p>
              )}
            </div>

            {selectedDeployment && (
              <div className="incident-link-preview" role="note">
                <div className="incident-link-preview-row">
                  <strong>{selectedDeployment.version}</strong>
                  <StatusBadge value={selectedDeployment.status} />
                  <StatusBadge value={selectedDeployment.environment} />
                </div>
                <div className="incident-link-preview-meta">
                  <span>
                    Commit: {formatShortSha(selectedDeployment.commitSha)}
                  </span>
                  <span>·</span>
                  <span>Branch: {selectedDeployment.branch || 'main'}</span>
                  {selectedDeployment.createdAt && (
                    <>
                      <span>·</span>
                      <span>{formatDateTime(selectedDeployment.createdAt)}</span>
                    </>
                  )}
                </div>
              </div>
            )}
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
                deploymentsState.isLoading ||
                Boolean(deploymentsState.error) ||
                noDeploymentsAvailable ||
                !selectedDeploymentId ||
                (isReplacing && selectedDeploymentId === currentDeploymentId)
              }
            >
              {isSubmitting ? (
                <>
                  <Loader2 size={15} className="icon-spin" aria-hidden="true" />
                  <span>{submitLabel}</span>
                </>
              ) : (
                <>
                  <Link2 size={15} aria-hidden="true" />
                  <span>{submitLabel}</span>
                </>
              )}
            </button>
          </footer>
        </form>
      </div>
    </div>
  );
}

export default IncidentLinkDeploymentModal;
