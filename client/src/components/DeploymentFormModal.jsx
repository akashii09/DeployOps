import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Info, Loader2, X } from 'lucide-react';
import StatusBadge from './StatusBadge';
import { createDeployment } from '../services/deploymentService';
import { extractApiError } from '../utils/apiHelpers';
import { formatLabel } from '../utils/formatters';

const OBJECT_ID_REGEX = /^[a-fA-F0-9]{24}$/;
const VERSION_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9._+-]*$/;
const COMMIT_SHA_REGEX = /^[a-fA-F0-9]{7,40}$/;

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const INITIAL_VALUES = {
  service: '',
  version: '',
  commitSha: '',
  branch: 'main',
  releaseNotes: '',
};

function DeploymentFormModal({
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

  const dialogRef = useRef(null);
  const serviceSelectRef = useRef(null);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (isOpen && canCreate) {
      if (!wasOpenRef.current) {
        wasOpenRef.current = true;
        setValues(INITIAL_VALUES);
        setFieldErrors({});
        setFormError('');
        setIsSubmitting(false);

        const focusTimer = setTimeout(() => {
          serviceSelectRef.current?.focus();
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

  function validateForm() {
    const errors = {};
    const trimmedService = values.service.trim();
    const trimmedVersion = values.version.trim();
    const trimmedSha = values.commitSha.trim();
    const trimmedBranch = values.branch.trim();
    const trimmedNotes = values.releaseNotes.trim();

    if (!trimmedService) {
      errors.service = 'Please select an active service.';
    } else if (!OBJECT_ID_REGEX.test(trimmedService)) {
      errors.service = 'Selected service has an invalid identifier.';
    } else if (
      !eligibleServices.some((svc) => String(svc.id) === trimmedService)
    ) {
      errors.service =
        'Selected service is not eligible or active for deployment.';
    }

    if (!trimmedVersion) {
      errors.version = 'Version is required.';
    } else if (trimmedVersion.length > 64) {
      errors.version = 'Version cannot exceed 64 characters.';
    } else if (!VERSION_REGEX.test(trimmedVersion)) {
      errors.version =
        'Version must start with a letter or number and use only letters, numbers, dots, underscores, pluses, or hyphens.';
    }

    if (!trimmedSha) {
      errors.commitSha = 'Commit SHA is required.';
    } else if (!COMMIT_SHA_REGEX.test(trimmedSha)) {
      errors.commitSha =
        'Commit SHA must be a 7 to 40 character hexadecimal string.';
    }

    if (trimmedBranch.length > 120) {
      errors.branch = 'Branch name cannot exceed 120 characters.';
    }

    if (trimmedNotes.length > 1000) {
      errors.releaseNotes = 'Release notes cannot exceed 1000 characters.';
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

    const trimmedBranch = values.branch.trim();
    const trimmedNotes = values.releaseNotes.trim();

    // Only submit backend-supported creation fields; environment, status,
    // initiatedBy, startedAt, and finishedAt are derived server-side.
    const payload = {
      service: values.service.trim(),
      version: values.version.trim(),
      commitSha: values.commitSha.trim().toLowerCase(),
      ...(trimmedBranch ? { branch: trimmedBranch } : {}),
      ...(trimmedNotes ? { releaseNotes: trimmedNotes } : {}),
    };

    try {
      const response = await createDeployment(payload);
      onSuccess(response?.data);
    } catch (error) {
      const parsed = extractApiError(
        error,
        'Unable to create deployment. Please try again.'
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
        aria-labelledby="create-deployment-title"
        aria-describedby="create-deployment-subtitle"
      >
        <header className="modal-header">
          <div>
            <h2 id="create-deployment-title" className="modal-title">
              New Deployment
            </h2>
            <p id="create-deployment-subtitle" className="modal-subtitle">
              Trigger a pending release record for an active service.
            </p>
          </div>

          <button
            type="button"
            className="modal-close-btn"
            aria-label="Close create deployment modal"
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
                      ? 'There are no active services in the catalog. Create or activate a service first.'
                      : 'You do not own any active services eligible for deployment.'}
                  </p>
                </div>
              </div>
            )}

            <div className="form-field">
              <label htmlFor="deployment-service" className="form-label">
                Service <span className="required-mark">*</span>
              </label>
              <select
                ref={serviceSelectRef}
                id="deployment-service"
                name="service"
                className={`form-select form-select-full ${fieldErrors.service ? 'form-input-error' : ''}`}
                value={values.service}
                onChange={(e) => handleFieldChange('service', e.target.value)}
                aria-invalid={Boolean(fieldErrors.service)}
                aria-describedby={
                  fieldErrors.service
                    ? 'deployment-service-error'
                    : 'deployment-service-hint'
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
                    {svc.name} ({formatLabel(svc.environment)})
                  </option>
                ))}
              </select>
              {fieldErrors.service ? (
                <p id="deployment-service-error" className="form-error">
                  {fieldErrors.service}
                </p>
              ) : (
                <p id="deployment-service-hint" className="form-hint">
                  Only active services{' '}
                  {isAdmin ? 'in the catalog' : 'you own'} can be deployed.
                </p>
              )}
            </div>

            {selectedService && (
              <div className="deployment-derived-box" role="note">
                <span className="deployment-derived-label">
                  Target environment:
                </span>
                <StatusBadge value={selectedService.environment} />
                <span className="deployment-derived-note">
                  Set automatically by the service; initial status will be
                  pending.
                </span>
              </div>
            )}

            <div className="modal-grid">
              <div className="form-field">
                <label htmlFor="deployment-version" className="form-label">
                  Version <span className="required-mark">*</span>
                </label>
                <input
                  id="deployment-version"
                  name="version"
                  type="text"
                  className={`form-input ${fieldErrors.version ? 'form-input-error' : ''}`}
                  placeholder="e.g. v1.4.2"
                  value={values.version}
                  onChange={(e) => handleFieldChange('version', e.target.value)}
                  aria-invalid={Boolean(fieldErrors.version)}
                  aria-describedby={
                    fieldErrors.version
                      ? 'deployment-version-error'
                      : 'deployment-version-hint'
                  }
                  disabled={isSubmitting}
                  maxLength={64}
                  required
                />
                {fieldErrors.version ? (
                  <p id="deployment-version-error" className="form-error">
                    {fieldErrors.version}
                  </p>
                ) : (
                  <p id="deployment-version-hint" className="form-hint">
                    1–64 chars (letters, numbers, ., _, +, -).
                  </p>
                )}
              </div>

              <div className="form-field">
                <label htmlFor="deployment-commit-sha" className="form-label">
                  Commit SHA <span className="required-mark">*</span>
                </label>
                <input
                  id="deployment-commit-sha"
                  name="commitSha"
                  type="text"
                  className={`form-input form-input-mono ${fieldErrors.commitSha ? 'form-input-error' : ''}`}
                  placeholder="e.g. a1b2c3d"
                  value={values.commitSha}
                  onChange={(e) =>
                    handleFieldChange('commitSha', e.target.value)
                  }
                  aria-invalid={Boolean(fieldErrors.commitSha)}
                  aria-describedby={
                    fieldErrors.commitSha
                      ? 'deployment-commit-sha-error'
                      : 'deployment-commit-sha-hint'
                  }
                  disabled={isSubmitting}
                  maxLength={40}
                  required
                />
                {fieldErrors.commitSha ? (
                  <p id="deployment-commit-sha-error" className="form-error">
                    {fieldErrors.commitSha}
                  </p>
                ) : (
                  <p id="deployment-commit-sha-hint" className="form-hint">
                    7–40 hexadecimal characters.
                  </p>
                )}
              </div>
            </div>

            <div className="form-field">
              <label htmlFor="deployment-branch" className="form-label">
                Branch
              </label>
              <input
                id="deployment-branch"
                name="branch"
                type="text"
                className={`form-input ${fieldErrors.branch ? 'form-input-error' : ''}`}
                placeholder="main"
                value={values.branch}
                onChange={(e) => handleFieldChange('branch', e.target.value)}
                aria-invalid={Boolean(fieldErrors.branch)}
                aria-describedby={
                  fieldErrors.branch
                    ? 'deployment-branch-error'
                    : 'deployment-branch-hint'
                }
                disabled={isSubmitting}
                maxLength={120}
              />
              {fieldErrors.branch ? (
                <p id="deployment-branch-error" className="form-error">
                  {fieldErrors.branch}
                </p>
              ) : (
                <p id="deployment-branch-hint" className="form-hint">
                  Optional, up to 120 characters. Defaults to main.
                </p>
              )}
            </div>

            <div className="form-field">
              <label htmlFor="deployment-release-notes" className="form-label">
                Release Notes
              </label>
              <textarea
                id="deployment-release-notes"
                name="releaseNotes"
                rows={3}
                className={`form-input form-textarea ${fieldErrors.releaseNotes ? 'form-input-error' : ''}`}
                placeholder="Summary of changes included in this release..."
                value={values.releaseNotes}
                onChange={(e) =>
                  handleFieldChange('releaseNotes', e.target.value)
                }
                aria-invalid={Boolean(fieldErrors.releaseNotes)}
                aria-describedby={
                  fieldErrors.releaseNotes
                    ? 'deployment-release-notes-error'
                    : 'deployment-release-notes-hint'
                }
                disabled={isSubmitting}
                maxLength={1000}
              />
              {fieldErrors.releaseNotes ? (
                <p id="deployment-release-notes-error" className="form-error">
                  {fieldErrors.releaseNotes}
                </p>
              ) : (
                <p id="deployment-release-notes-hint" className="form-hint">
                  Optional. {values.releaseNotes.trim().length} / 1000
                  characters.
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
                  <span>Creating deployment...</span>
                </>
              ) : (
                <span>Create Deployment</span>
              )}
            </button>
          </footer>
        </form>
      </div>
    </div>
  );
}

export default DeploymentFormModal;
