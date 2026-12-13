import { useEffect, useRef, useState } from 'react';
import { AlertCircle, ArrowRight, Loader2, X } from 'lucide-react';
import StatusBadge from '../StatusBadge';
import { updateIncidentStatus } from '../../services/incidentService';
import { extractApiError } from '../../utils/apiHelpers';
import { formatLabel } from '../../utils/formatters';

const MAX_TEXT_LENGTH = 2000;

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const TRANSITION_COPY = Object.freeze({
  acknowledged: {
    title: 'Acknowledge Incident',
    subtitle: 'Confirm that an engineer has seen and acknowledged this incident.',
    submitLabel: 'Acknowledge Incident',
    buttonVariant: 'btn-primary',
  },
  investigating: {
    title: 'Start Investigation',
    subtitle: 'Move this incident into active investigation.',
    submitLabel: 'Start Investigation',
    buttonVariant: 'btn-primary',
  },
  resolved: {
    title: 'Resolve Incident',
    subtitle: 'Record the resolution summary and mark this incident as resolved.',
    submitLabel: 'Resolve Incident',
    buttonVariant: 'btn-primary',
  },
  open: {
    title: 'Reopen Incident',
    subtitle:
      'Reopening clears the previous resolved timestamp and resolution summary while keeping timeline history.',
    submitLabel: 'Reopen Incident',
    buttonVariant: 'btn-primary',
  },
  closed: {
    title: 'Close Incident',
    subtitle:
      'Closing is terminal. Once closed, no further status transitions are permitted.',
    submitLabel: 'Close Incident',
    buttonVariant: 'btn-danger',
  },
});

function IncidentStatusModal({
  isOpen,
  incident,
  targetStatus,
  onClose,
  onSuccess,
  canManageStatus = false,
  returnFocusRef,
  fallbackFocusRef,
}) {
  const [resolutionSummary, setResolutionSummary] = useState('');
  const [message, setMessage] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const dialogRef = useRef(null);
  const summaryInputRef = useRef(null);
  const messageInputRef = useRef(null);
  const wasOpenRef = useRef(false);
  const lastTransitionKeyRef = useRef('');

  const isResolving = targetStatus === 'resolved';
  const copy = TRANSITION_COPY[targetStatus] || {
    title: `Update Status to ${formatLabel(targetStatus)}`,
    subtitle: 'Confirm this incident status transition.',
    submitLabel: 'Update Status',
    buttonVariant: 'btn-primary',
  };

  useEffect(() => {
    const activeKey =
      isOpen && incident?.id && targetStatus
        ? `${incident.id}:${targetStatus}`
        : '';

    if (isOpen && canManageStatus && incident && targetStatus) {
      const isNewOpen = !wasOpenRef.current;
      const isChangedTransition = lastTransitionKeyRef.current !== activeKey;

      if (isNewOpen || isChangedTransition) {
        wasOpenRef.current = true;
        lastTransitionKeyRef.current = activeKey;
        setResolutionSummary('');
        setMessage('');
        setFieldErrors({});
        setFormError('');
        setIsSubmitting(false);

        const focusTimer = setTimeout(() => {
          if (targetStatus === 'resolved') {
            summaryInputRef.current?.focus();
          } else {
            messageInputRef.current?.focus();
          }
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
      lastTransitionKeyRef.current = '';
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
    canManageStatus,
    incident,
    targetStatus,
    returnFocusRef,
    fallbackFocusRef,
  ]);

  useEffect(() => {
    if (!isOpen || !canManageStatus) {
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
  }, [isOpen, canManageStatus, isSubmitting, onClose]);

  if (!isOpen || !canManageStatus || !incident || !targetStatus) {
    return null;
  }

  function validateForm() {
    const errors = {};
    const trimmedSummary = resolutionSummary.trim();
    const trimmedMessage = message.trim();

    if (isResolving) {
      if (!trimmedSummary) {
        errors.resolutionSummary =
          'Resolution summary is required when resolving an incident.';
      } else if (trimmedSummary.length > MAX_TEXT_LENGTH) {
        errors.resolutionSummary = `Resolution summary cannot exceed ${MAX_TEXT_LENGTH} characters.`;
      }
    }

    if (trimmedMessage.length > MAX_TEXT_LENGTH) {
      errors.message = `Timeline message cannot exceed ${MAX_TEXT_LENGTH} characters.`;
    }

    return errors;
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (isSubmitting || !canManageStatus) {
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

    const trimmedSummary = resolutionSummary.trim();
    const trimmedMessage = message.trim();

    // Send strictly PATCH /api/incidents/:id/status schema fields.
    // Omit whitespace-only optional message strings explicitly.
    const payload = {
      status: targetStatus,
      ...(isResolving ? { resolutionSummary: trimmedSummary } : {}),
      ...(trimmedMessage ? { message: trimmedMessage } : {}),
    };

    try {
      const response = await updateIncidentStatus(incident.id, payload);
      onSuccess(response?.data || null, targetStatus);
    } catch (error) {
      const parsed = extractApiError(
        error,
        'Unable to update incident status. Please try again.'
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
        aria-labelledby="incident-status-modal-title"
        aria-describedby="incident-status-modal-subtitle"
      >
        <header className="modal-header">
          <div>
            <h2 id="incident-status-modal-title" className="modal-title">
              {copy.title}
            </h2>
            <p id="incident-status-modal-subtitle" className="modal-subtitle">
              {copy.subtitle}
            </p>
          </div>

          <button
            type="button"
            className="modal-close-btn"
            aria-label="Close status transition modal"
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
              <span className="deployment-derived-label">Transition:</span>
              <StatusBadge value={incident.status} />
              <ArrowRight
                size={14}
                className="timeline-arrow-icon"
                aria-hidden="true"
              />
              <StatusBadge value={targetStatus} />
            </div>

            {isResolving && (
              <div className="form-field">
                <label
                  htmlFor="incident-resolution-summary"
                  className="form-label"
                >
                  Resolution Summary <span className="required-mark">*</span>
                </label>
                <textarea
                  ref={summaryInputRef}
                  id="incident-resolution-summary"
                  name="resolutionSummary"
                  rows={4}
                  className={`form-input form-textarea ${fieldErrors.resolutionSummary ? 'form-input-error' : ''}`}
                  placeholder="Explain the root cause fix, mitigation steps, and verification..."
                  value={resolutionSummary}
                  onChange={(event) => {
                    setResolutionSummary(event.target.value);
                    if (fieldErrors.resolutionSummary) {
                      setFieldErrors((prev) => ({
                        ...prev,
                        resolutionSummary: '',
                      }));
                    }
                  }}
                  aria-invalid={Boolean(fieldErrors.resolutionSummary)}
                  aria-describedby={
                    fieldErrors.resolutionSummary
                      ? 'incident-resolution-summary-error'
                      : 'incident-resolution-summary-hint'
                  }
                  disabled={isSubmitting}
                  maxLength={MAX_TEXT_LENGTH}
                  required
                />
                {fieldErrors.resolutionSummary ? (
                  <p
                    id="incident-resolution-summary-error"
                    className="form-error"
                  >
                    {fieldErrors.resolutionSummary}
                  </p>
                ) : (
                  <p
                    id="incident-resolution-summary-hint"
                    className="form-hint"
                  >
                    Required. {resolutionSummary.trim().length} /{' '}
                    {MAX_TEXT_LENGTH} characters.
                  </p>
                )}
              </div>
            )}

            <div className="form-field">
              <label htmlFor="incident-status-message" className="form-label">
                Timeline Message
              </label>
              <textarea
                ref={messageInputRef}
                id="incident-status-message"
                name="message"
                rows={3}
                className={`form-input form-textarea ${fieldErrors.message ? 'form-input-error' : ''}`}
                placeholder="Optional note added to the incident timeline..."
                value={message}
                onChange={(event) => {
                  setMessage(event.target.value);
                  if (fieldErrors.message) {
                    setFieldErrors((prev) => ({
                      ...prev,
                      message: '',
                    }));
                  }
                }}
                aria-invalid={Boolean(fieldErrors.message)}
                aria-describedby={
                  fieldErrors.message
                    ? 'incident-status-message-error'
                    : 'incident-status-message-hint'
                }
                disabled={isSubmitting}
                maxLength={MAX_TEXT_LENGTH}
              />
              {fieldErrors.message ? (
                <p id="incident-status-message-error" className="form-error">
                  {fieldErrors.message}
                </p>
              ) : (
                <p id="incident-status-message-hint" className="form-hint">
                  Optional. Leave blank to use the default system message.{' '}
                  {message.trim().length} / {MAX_TEXT_LENGTH} characters.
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
              className={`btn ${copy.buttonVariant}`}
              disabled={isSubmitting}
            >
              {isSubmitting ? (
                <>
                  <Loader2 size={15} className="icon-spin" aria-hidden="true" />
                  <span>Updating status...</span>
                </>
              ) : (
                <span>{copy.submitLabel}</span>
              )}
            </button>
          </footer>
        </form>
      </div>
    </div>
  );
}

export default IncidentStatusModal;
