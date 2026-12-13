import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Loader2, X } from 'lucide-react';
import { createService, updateService } from '../services/serviceService';
import { extractApiError } from '../utils/apiHelpers';
import { ENVIRONMENTS } from '../utils/constants';
import { formatLabel } from '../utils/formatters';

const SERVICE_NAME_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/;
const HTTP_URL_REGEX = /^https?:\/\/.+/;
const OBJECT_ID_REGEX = /^[a-fA-F0-9]{24}$/;

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const INITIAL_FORM_VALUES = {
  name: '',
  environment: '',
  description: '',
  repositoryUrl: '',
  healthCheckUrl: '',
  isActive: true,
  owner: '',
};

function buildEditInitialValues(service) {
  return {
    name: service?.name || '',
    environment: service?.environment || '',
    description: service?.description ?? '',
    repositoryUrl: service?.repositoryUrl ?? '',
    healthCheckUrl: service?.healthCheckUrl ?? '',
    isActive: Boolean(service?.isActive),
    owner: service?.owner ? String(service.owner) : '',
  };
}

function ServiceFormModal({
  mode = 'create',
  initialService = null,
  isOpen,
  onClose,
  onSuccess,
  currentUserRole,
  currentUserId,
  returnFocusRef,
  fallbackFocusRef,
}) {
  const isEditMode = mode === 'edit';
  const isAdmin = currentUserRole === 'admin';
  const isOwnerDeveloper =
    currentUserRole === 'developer' &&
    Boolean(currentUserId) &&
    Boolean(initialService?.owner) &&
    String(initialService.owner) === String(currentUserId);

  const canSubmit = isEditMode
    ? Boolean(initialService) && (isAdmin || isOwnerDeveloper)
    : isAdmin || currentUserRole === 'developer';

  const [values, setValues] = useState(INITIAL_FORM_VALUES);
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const dialogRef = useRef(null);
  const nameInputRef = useRef(null);
  const initializedKeyRef = useRef(null);

  const openKey =
    isOpen && canSubmit
      ? isEditMode
        ? `edit:${initialService?.id || ''}`
        : 'create'
      : null;

  // Initialize fields only when opening or switching target service (never on ordinary re-renders).
  useEffect(() => {
    if (openKey) {
      if (initializedKeyRef.current !== openKey) {
        initializedKeyRef.current = openKey;
        setValues(
          isEditMode
            ? buildEditInitialValues(initialService)
            : INITIAL_FORM_VALUES
        );
        setFieldErrors({});
        setFormError('');
        setIsSubmitting(false);

        const focusTimer = setTimeout(() => {
          nameInputRef.current?.focus();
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

    if (initializedKeyRef.current !== null) {
      initializedKeyRef.current = null;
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
    openKey,
    isEditMode,
    initialService,
    returnFocusRef,
    fallbackFocusRef,
  ]);

  // Handle Escape dismissal (when idle) and keep Tab focus trapped inside dialog.
  useEffect(() => {
    if (!isOpen || !canSubmit) {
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
  }, [isOpen, canSubmit, isSubmitting, onClose]);

  if (!isOpen || !canSubmit) {
    return null;
  }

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
    if (formError === 'No changes to save.') {
      setFormError('');
    }
  }

  function validateForm() {
    const errors = {};
    const trimmedName = values.name.trim();
    const trimmedDescription = values.description.trim();
    const trimmedRepo = values.repositoryUrl.trim();
    const trimmedHealth = values.healthCheckUrl.trim();
    const trimmedOwner = values.owner.trim();

    if (!trimmedName) {
      errors.name = 'Service name is required.';
    } else if (trimmedName.length < 2) {
      errors.name = 'Service name must be at least 2 characters.';
    } else if (trimmedName.length > 80) {
      errors.name = 'Service name cannot exceed 80 characters.';
    } else if (!SERVICE_NAME_REGEX.test(trimmedName)) {
      errors.name =
        'Service name must start with a letter or number and use only letters, numbers, dots, underscores, or hyphens.';
    }

    if (!values.environment || !ENVIRONMENTS.includes(values.environment)) {
      errors.environment = 'Please select an environment.';
    }

    if (trimmedDescription.length > 500) {
      errors.description = 'Description cannot exceed 500 characters.';
    }

    if (trimmedRepo) {
      if (!HTTP_URL_REGEX.test(trimmedRepo)) {
        errors.repositoryUrl =
          'Repository URL must start with http:// or https://.';
      }
    } else if (
      isEditMode &&
      (initialService?.repositoryUrl ?? '').trim() !== ''
    ) {
      errors.repositoryUrl =
        'Existing repository URL cannot be cleared to blank. Keep the current URL or enter a valid http:// or https:// URL.';
    }

    if (trimmedHealth) {
      if (!HTTP_URL_REGEX.test(trimmedHealth)) {
        errors.healthCheckUrl =
          'Health check URL must start with http:// or https://.';
      }
    } else if (
      isEditMode &&
      (initialService?.healthCheckUrl ?? '').trim() !== ''
    ) {
      errors.healthCheckUrl =
        'Existing health check URL cannot be cleared to blank. Keep the current URL or enter a valid http:// or https:// URL.';
    }

    if (isAdmin) {
      if (isEditMode) {
        if (!trimmedOwner) {
          errors.owner = 'Owner ID cannot be blank when editing a service.';
        } else if (!OBJECT_ID_REGEX.test(trimmedOwner)) {
          errors.owner = 'Owner ID must be a 24-character hexadecimal ObjectId.';
        }
      } else if (trimmedOwner && !OBJECT_ID_REGEX.test(trimmedOwner)) {
        errors.owner = 'Owner ID must be a 24-character hexadecimal ObjectId.';
      }
    }

    return errors;
  }

  function buildCreatePayload() {
    const payload = {
      name: values.name.trim(),
      environment: values.environment,
      isActive: Boolean(values.isActive),
    };

    const trimmedDescription = values.description.trim();
    if (trimmedDescription) {
      payload.description = trimmedDescription;
    }

    const trimmedRepo = values.repositoryUrl.trim();
    if (trimmedRepo) {
      payload.repositoryUrl = trimmedRepo;
    }

    const trimmedHealth = values.healthCheckUrl.trim();
    if (trimmedHealth) {
      payload.healthCheckUrl = trimmedHealth;
    }

    if (isAdmin) {
      const trimmedOwner = values.owner.trim();
      if (trimmedOwner) {
        payload.owner = trimmedOwner;
      }
    }

    return payload;
  }

  function buildEditDiffPayload() {
    const diffPayload = {};

    const initialName = (initialService?.name || '').trim();
    const initialEnv = initialService?.environment || '';
    const initialDesc = (initialService?.description ?? '').trim();
    const initialRepo = (initialService?.repositoryUrl ?? '').trim();
    const initialHealth = (initialService?.healthCheckUrl ?? '').trim();
    const initialOwner = initialService?.owner
      ? String(initialService.owner)
      : '';

    const nextName = values.name.trim();
    const nextEnv = values.environment;
    const nextDesc = values.description.trim();
    const nextRepo = values.repositoryUrl.trim();
    const nextHealth = values.healthCheckUrl.trim();
    const nextOwner = values.owner.trim();

    if (nextName !== initialName) {
      diffPayload.name = nextName;
    }
    if (nextEnv !== initialEnv) {
      diffPayload.environment = nextEnv;
    }
    if (nextDesc !== initialDesc) {
      // Preserves `""` so descriptions can be intentionally cleared via PATCH.
      diffPayload.description = nextDesc;
    }
    if (nextRepo && nextRepo !== initialRepo) {
      diffPayload.repositoryUrl = nextRepo;
    }
    if (nextHealth && nextHealth !== initialHealth) {
      diffPayload.healthCheckUrl = nextHealth;
    }
    if (isAdmin && nextOwner && nextOwner !== initialOwner) {
      diffPayload.owner = nextOwner;
    }

    return diffPayload;
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (isSubmitting) {
      return;
    }

    setFormError('');
    const validationErrors = validateForm();
    if (Object.keys(validationErrors).length > 0) {
      setFieldErrors(validationErrors);
      return;
    }

    setFieldErrors({});

    if (isEditMode) {
      const diffPayload = buildEditDiffPayload();
      if (Object.keys(diffPayload).length === 0) {
        setFormError('No changes to save.');
        return;
      }

      setIsSubmitting(true);
      try {
        const response = await updateService(initialService.id, diffPayload);
        onSuccess(response?.data);
      } catch (error) {
        const parsed = extractApiError(
          error,
          'Unable to update service. Please try again.'
        );

        const nextFieldErrors = { ...parsed.fieldErrors };
        if (
          isAdmin &&
          parsed.status === 404 &&
          parsed.message.toLowerCase().includes('owner') &&
          !nextFieldErrors.owner
        ) {
          nextFieldErrors.owner = parsed.message;
        }
        if (
          parsed.status === 409 &&
          parsed.message.toLowerCase().includes('deployments exist') &&
          !nextFieldErrors.environment
        ) {
          nextFieldErrors.environment = parsed.message;
        }

        if (Object.keys(nextFieldErrors).length > 0) {
          setFieldErrors(nextFieldErrors);
        }
        setFormError(parsed.message);
      } finally {
        setIsSubmitting(false);
      }
      return;
    }

    setIsSubmitting(true);
    try {
      const response = await createService(buildCreatePayload());
      onSuccess(response?.data);
    } catch (error) {
      const parsed = extractApiError(
        error,
        'Unable to create service. Please try again.'
      );

      const nextFieldErrors = { ...parsed.fieldErrors };
      if (
        isAdmin &&
        parsed.status === 404 &&
        parsed.message.toLowerCase().includes('owner') &&
        !nextFieldErrors.owner
      ) {
        nextFieldErrors.owner = parsed.message;
      }

      if (Object.keys(nextFieldErrors).length > 0) {
        setFieldErrors(nextFieldErrors);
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

  const titleText = isEditMode ? 'Edit Service' : 'New Service';
  const subtitleText = isEditMode
    ? `Update configuration for ${initialService?.name || 'this service'}.`
    : 'Register a cloud service in the DeployOps catalog.';
  const closeAriaLabel = isEditMode
    ? 'Close edit service modal'
    : 'Close create service modal';
  const submitLabel = isEditMode ? 'Save Changes' : 'Create Service';
  const submittingLabel = isEditMode
    ? 'Saving changes...'
    : 'Creating service...';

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
        aria-labelledby="service-modal-title"
        aria-describedby="service-modal-subtitle"
      >
        <header className="modal-header">
          <div>
            <h2 id="service-modal-title" className="modal-title">
              {titleText}
            </h2>
            <p id="service-modal-subtitle" className="modal-subtitle">
              {subtitleText}
            </p>
          </div>

          <button
            type="button"
            className="modal-close-btn"
            aria-label={closeAriaLabel}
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

            <div className="modal-grid">
              <div className="form-field">
                <label htmlFor="service-name" className="form-label">
                  Service Name <span className="required-mark">*</span>
                </label>
                <input
                  ref={nameInputRef}
                  id="service-name"
                  name="name"
                  type="text"
                  className={`form-input ${fieldErrors.name ? 'form-input-error' : ''}`}
                  placeholder="e.g. auth-api"
                  value={values.name}
                  onChange={(e) => handleFieldChange('name', e.target.value)}
                  aria-invalid={Boolean(fieldErrors.name)}
                  aria-describedby={
                    fieldErrors.name ? 'service-name-error' : 'service-name-hint'
                  }
                  disabled={isSubmitting}
                  maxLength={80}
                  required
                />
                {fieldErrors.name ? (
                  <p id="service-name-error" className="form-error">
                    {fieldErrors.name}
                  </p>
                ) : (
                  <p id="service-name-hint" className="form-hint">
                    2–80 characters. Letters, numbers, dots, underscores, hyphens.
                  </p>
                )}
              </div>

              <div className="form-field">
                <label htmlFor="service-environment" className="form-label">
                  Environment <span className="required-mark">*</span>
                </label>
                <select
                  id="service-environment"
                  name="environment"
                  className={`form-select form-select-full ${fieldErrors.environment ? 'form-input-error' : ''}`}
                  value={values.environment}
                  onChange={(e) =>
                    handleFieldChange('environment', e.target.value)
                  }
                  aria-invalid={Boolean(fieldErrors.environment)}
                  aria-describedby={
                    fieldErrors.environment
                      ? 'service-environment-error'
                      : undefined
                  }
                  disabled={isSubmitting}
                  required
                >
                  <option value="">Select environment...</option>
                  {ENVIRONMENTS.map((env) => (
                    <option key={env} value={env}>
                      {formatLabel(env)}
                    </option>
                  ))}
                </select>
                {fieldErrors.environment && (
                  <p id="service-environment-error" className="form-error">
                    {fieldErrors.environment}
                  </p>
                )}
              </div>
            </div>

            <div className="form-field">
              <label htmlFor="service-description" className="form-label">
                Description
              </label>
              <textarea
                id="service-description"
                name="description"
                rows={3}
                className={`form-input form-textarea ${fieldErrors.description ? 'form-input-error' : ''}`}
                placeholder="Brief summary of responsibilities and dependencies..."
                value={values.description}
                onChange={(e) =>
                  handleFieldChange('description', e.target.value)
                }
                aria-invalid={Boolean(fieldErrors.description)}
                aria-describedby={
                  fieldErrors.description
                    ? 'service-description-error'
                    : 'service-description-hint'
                }
                disabled={isSubmitting}
                maxLength={500}
              />
              {fieldErrors.description ? (
                <p id="service-description-error" className="form-error">
                  {fieldErrors.description}
                </p>
              ) : (
                <p id="service-description-hint" className="form-hint">
                  Optional. {values.description.trim().length} / 500 characters.
                </p>
              )}
            </div>

            <div className="form-field">
              <label htmlFor="service-repo-url" className="form-label">
                Repository URL
              </label>
              <input
                id="service-repo-url"
                name="repositoryUrl"
                type="url"
                className={`form-input ${fieldErrors.repositoryUrl ? 'form-input-error' : ''}`}
                placeholder="https://github.com/org/service-repo"
                value={values.repositoryUrl}
                onChange={(e) =>
                  handleFieldChange('repositoryUrl', e.target.value)
                }
                aria-invalid={Boolean(fieldErrors.repositoryUrl)}
                aria-describedby={
                  fieldErrors.repositoryUrl
                    ? 'service-repo-url-error'
                    : undefined
                }
                disabled={isSubmitting}
              />
              {fieldErrors.repositoryUrl && (
                <p id="service-repo-url-error" className="form-error">
                  {fieldErrors.repositoryUrl}
                </p>
              )}
            </div>

            <div className="form-field">
              <label htmlFor="service-health-url" className="form-label">
                Health Check URL
              </label>
              <input
                id="service-health-url"
                name="healthCheckUrl"
                type="url"
                className={`form-input ${fieldErrors.healthCheckUrl ? 'form-input-error' : ''}`}
                placeholder="https://api.example.com/health"
                value={values.healthCheckUrl}
                onChange={(e) =>
                  handleFieldChange('healthCheckUrl', e.target.value)
                }
                aria-invalid={Boolean(fieldErrors.healthCheckUrl)}
                aria-describedby={
                  fieldErrors.healthCheckUrl
                    ? 'service-health-url-error'
                    : undefined
                }
                disabled={isSubmitting}
              />
              {fieldErrors.healthCheckUrl && (
                <p id="service-health-url-error" className="form-error">
                  {fieldErrors.healthCheckUrl}
                </p>
              )}
            </div>

            {isAdmin && (
              <div className="form-field">
                <label htmlFor="service-owner" className="form-label">
                  Owner ID
                </label>
                <input
                  id="service-owner"
                  name="owner"
                  type="text"
                  className={`form-input form-input-mono ${fieldErrors.owner ? 'form-input-error' : ''}`}
                  placeholder={
                    isEditMode
                      ? '24-character ObjectId'
                      : 'Optional 24-character ObjectId'
                  }
                  value={values.owner}
                  onChange={(e) => handleFieldChange('owner', e.target.value)}
                  aria-invalid={Boolean(fieldErrors.owner)}
                  aria-describedby={
                    fieldErrors.owner
                      ? 'service-owner-error'
                      : 'service-owner-hint'
                  }
                  disabled={isSubmitting}
                  maxLength={24}
                  required={isEditMode}
                />
                {fieldErrors.owner ? (
                  <p id="service-owner-error" className="form-error">
                    {fieldErrors.owner}
                  </p>
                ) : (
                  <p id="service-owner-hint" className="form-hint">
                    {isEditMode
                      ? 'Must reference an active Admin or Developer.'
                      : 'Leave blank to assign ownership to your admin account. Must reference an active Admin or Developer.'}
                  </p>
                )}
              </div>
            )}

            {!isEditMode && (
              <label className="checkbox-field" htmlFor="service-is-active">
                <input
                  id="service-is-active"
                  name="isActive"
                  type="checkbox"
                  className="checkbox-input"
                  checked={values.isActive}
                  onChange={(e) =>
                    handleFieldChange('isActive', e.target.checked)
                  }
                  disabled={isSubmitting}
                />
                <span className="checkbox-text">
                  <strong>Service is active</strong>
                  <span className="checkbox-sub">
                    Active services can receive new deployments and incidents.
                  </span>
                </span>
              </label>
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
              disabled={isSubmitting}
            >
              {isSubmitting ? (
                <>
                  <Loader2 size={15} className="icon-spin" aria-hidden="true" />
                  <span>{submittingLabel}</span>
                </>
              ) : (
                <span>{submitLabel}</span>
              )}
            </button>
          </footer>
        </form>
      </div>
    </div>
  );
}

export default ServiceFormModal;
