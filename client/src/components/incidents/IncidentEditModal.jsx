import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Info, Loader2, X } from 'lucide-react';
import { updateIncident } from '../../services/incidentService';
import { extractApiError } from '../../utils/apiHelpers';
import { INCIDENT_SEVERITIES } from '../../utils/constants';
import { formatLabel } from '../../utils/formatters';

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const INITIAL_VALUES = {
  title: '',
  severity: 'medium',
  description: '',
};

function buildInitialValues(incident) {
  return {
    title: incident?.title ?? '',
    severity: incident?.severity || 'medium',
    description: incident?.description ?? '',
  };
}

function IncidentEditModal({
  isOpen,
  incident,
  onClose,
  onSuccess,
  canEditIncident = false,
  returnFocusRef,
  fallbackFocusRef,
}) {
  const [values, setValues] = useState(INITIAL_VALUES);
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const dialogRef = useRef(null);
  const titleInputRef = useRef(null);
  const initializedKeyRef = useRef(null);
  const baselineValuesRef = useRef(INITIAL_VALUES);
  const submitInFlightRef = useRef(false);
  const activeIncidentIdRef = useRef(incident?.id ? String(incident.id) : '');

  useEffect(() => {
    activeIncidentIdRef.current = incident?.id ? String(incident.id) : '';
  }, [incident?.id]);

  const openKey =
    isOpen && canEditIncident && incident?.id ? `edit:${incident.id}` : null;

  // Initialize form fields only when opening or switching incident so background
  // refreshes never overwrite unsaved edits.
  useEffect(() => {
    if (openKey) {
      if (initializedKeyRef.current !== openKey) {
        initializedKeyRef.current = openKey;
        const initial = buildInitialValues(incident);
        baselineValuesRef.current = initial;
        submitInFlightRef.current = false;
        setValues(initial);
        setFieldErrors({});
        setFormError('');
        setIsSubmitting(false);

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

    if (initializedKeyRef.current !== null) {
      initializedKeyRef.current = null;
      submitInFlightRef.current = false;
      queueMicrotask(() => {
        if (returnFocusRef?.current?.isConnected) {
          returnFocusRef.current.focus();
        } else if (fallbackFocusRef?.current?.isConnected) {
          fallbackFocusRef.current.focus();
        }
      });
    }

    return undefined;
  }, [openKey, incident, returnFocusRef, fallbackFocusRef]);

  // Handle Escape dismissal (when idle) and trap Tab navigation inside dialog.
  useEffect(() => {
    if (!isOpen || !canEditIncident) {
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
  }, [isOpen, canEditIncident, isSubmitting, onClose]);

  if (!isOpen || !canEditIncident || !incident?.id) {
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
    const trimmedTitle = values.title.trim();
    const trimmedDescription = values.description.trim();

    if (!trimmedTitle) {
      errors.title = 'Incident title is required.';
    } else if (trimmedTitle.length < 5) {
      errors.title = 'Incident title must be at least 5 characters.';
    } else if (trimmedTitle.length > 150) {
      errors.title = 'Incident title cannot exceed 150 characters.';
    }

    if (!INCIDENT_SEVERITIES.includes(values.severity)) {
      errors.severity = 'Please select a valid incident severity.';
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

  function buildChangedPayload() {
    const baseline = baselineValuesRef.current;
    const trimmedTitle = values.title.trim();
    const trimmedDescription = values.description.trim();

    const payload = {};
    if (trimmedTitle !== String(baseline.title ?? '').trim()) {
      payload.title = trimmedTitle;
    }
    if (values.severity !== baseline.severity) {
      payload.severity = values.severity;
    }
    if (trimmedDescription !== String(baseline.description ?? '').trim()) {
      payload.description = trimmedDescription;
    }

    return payload;
  }

  async function handleSubmit(event) {
    event.preventDefault();

    if (
      !canEditIncident ||
      !incident?.id ||
      submitInFlightRef.current ||
      isSubmitting
    ) {
      return;
    }

    setFormError('');
    const validationErrors = validateForm();
    if (Object.keys(validationErrors).length > 0) {
      setFieldErrors(validationErrors);
      return;
    }

    // Submit only changed editable fields allowed by PATCH /api/incidents/:id (.strict()).
    // service, deployment, status, and assignedTo are intentionally omitted.
    const payload = buildChangedPayload();
    if (Object.keys(payload).length === 0) {
      setFieldErrors({});
      setFormError('No changes to save.');
      return;
    }

    const targetIncidentId = String(incident.id);
    submitInFlightRef.current = true;
    setFieldErrors({});
    setIsSubmitting(true);

    try {
      const response = await updateIncident(targetIncidentId, payload);

      if (activeIncidentIdRef.current !== targetIncidentId) {
        return;
      }

      onSuccess(response?.data || null, payload);
    } catch (error) {
      if (activeIncidentIdRef.current !== targetIncidentId) {
        return;
      }

      const parsed = extractApiError(
        error,
        'Unable to update incident. Please try again.'
      );
      if (Object.keys(parsed.fieldErrors).length > 0) {
        setFieldErrors(parsed.fieldErrors);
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
        aria-labelledby="edit-incident-modal-title"
        aria-describedby="edit-incident-modal-subtitle"
      >
        <header className="modal-header">
          <div>
            <h2 id="edit-incident-modal-title" className="modal-title">
              Edit Incident
            </h2>
            <p id="edit-incident-modal-subtitle" className="modal-subtitle">
              Update incident title, severity, or description.
            </p>
          </div>

          <button
            type="button"
            className="modal-close-btn"
            aria-label="Close edit incident modal"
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

            <div className="info-banner info-banner-info" role="note">
              <Info
                size={17}
                className="info-banner-icon"
                aria-hidden="true"
              />
              <div className="info-banner-body">
                <p>
                  Severity changes are recorded in the incident timeline. Title
                  and description updates are logged in the audit trail.
                </p>
              </div>
            </div>

            <div className="form-field">
              <label htmlFor="edit-incident-title" className="form-label">
                Title <span className="required-mark">*</span>
              </label>
              <input
                ref={titleInputRef}
                id="edit-incident-title"
                name="title"
                type="text"
                className={`form-input ${fieldErrors.title ? 'form-input-error' : ''}`}
                placeholder="e.g. Elevated 502 errors on checkout API"
                value={values.title}
                onChange={(e) => handleFieldChange('title', e.target.value)}
                aria-invalid={Boolean(fieldErrors.title)}
                aria-describedby={
                  fieldErrors.title
                    ? 'edit-incident-title-error'
                    : 'edit-incident-title-hint'
                }
                disabled={isSubmitting}
                maxLength={150}
                required
              />
              {fieldErrors.title ? (
                <p id="edit-incident-title-error" className="form-error">
                  {fieldErrors.title}
                </p>
              ) : (
                <p id="edit-incident-title-hint" className="form-hint">
                  5–150 characters. {values.title.trim().length} / 150
                </p>
              )}
            </div>

            <div className="form-field">
              <label htmlFor="edit-incident-severity" className="form-label">
                Severity <span className="required-mark">*</span>
              </label>
              <select
                id="edit-incident-severity"
                name="severity"
                className={`form-select form-select-full ${fieldErrors.severity ? 'form-input-error' : ''}`}
                value={values.severity}
                onChange={(e) => handleFieldChange('severity', e.target.value)}
                aria-invalid={Boolean(fieldErrors.severity)}
                aria-describedby={
                  fieldErrors.severity
                    ? 'edit-incident-severity-error'
                    : 'edit-incident-severity-hint'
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
                <p id="edit-incident-severity-error" className="form-error">
                  {fieldErrors.severity}
                </p>
              ) : (
                <p id="edit-incident-severity-hint" className="form-hint">
                  Changing severity appends a severity change event to the
                  timeline.
                </p>
              )}
            </div>

            <div className="form-field">
              <label
                htmlFor="edit-incident-description"
                className="form-label"
              >
                Description <span className="required-mark">*</span>
              </label>
              <textarea
                id="edit-incident-description"
                name="description"
                rows={5}
                className={`form-input form-textarea ${fieldErrors.description ? 'form-input-error' : ''}`}
                placeholder="Describe symptoms, customer impact, error rates, and findings..."
                value={values.description}
                onChange={(e) =>
                  handleFieldChange('description', e.target.value)
                }
                aria-invalid={Boolean(fieldErrors.description)}
                aria-describedby={
                  fieldErrors.description
                    ? 'edit-incident-description-error'
                    : 'edit-incident-description-hint'
                }
                disabled={isSubmitting}
                maxLength={3000}
                required
              />
              {fieldErrors.description ? (
                <p id="edit-incident-description-error" className="form-error">
                  {fieldErrors.description}
                </p>
              ) : (
                <p id="edit-incident-description-hint" className="form-hint">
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
              disabled={isSubmitting}
            >
              {isSubmitting ? (
                <>
                  <Loader2 size={15} className="icon-spin" aria-hidden="true" />
                  <span>Saving changes...</span>
                </>
              ) : (
                <span>Save Changes</span>
              )}
            </button>
          </footer>
        </form>
      </div>
    </div>
  );
}

export default IncidentEditModal;
