import { useEffect, useRef, useState } from 'react';
import { AlertCircle, AlertTriangle, Loader2, X } from 'lucide-react';
import StatusBadge from './StatusBadge';
import { deactivateService } from '../services/serviceService';
import { extractApiError } from '../utils/apiHelpers';

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function DeactivateServiceModal({
  service = null,
  isOpen,
  onClose,
  onSuccess,
  currentUserRole,
  currentUserId,
  returnFocusRef,
  fallbackFocusRef,
}) {
  const isAdmin = currentUserRole === 'admin';
  const isOwnerDeveloper =
    currentUserRole === 'developer' &&
    Boolean(currentUserId) &&
    Boolean(service?.owner) &&
    String(service.owner) === String(currentUserId);

  const canDeactivate =
    Boolean(service?.id) &&
    Boolean(service?.isActive) &&
    (isAdmin || isOwnerDeveloper);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  const dialogRef = useRef(null);
  const cancelButtonRef = useRef(null);
  const initializedKeyRef = useRef(null);

  const openKey = isOpen && canDeactivate ? String(service.id) : null;

  useEffect(() => {
    if (openKey) {
      if (initializedKeyRef.current !== openKey) {
        initializedKeyRef.current = openKey;
        setErrorMessage('');
        setIsSubmitting(false);

        // Move initial focus to Cancel rather than the destructive Confirm button.
        const focusTimer = setTimeout(() => {
          cancelButtonRef.current?.focus();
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
  }, [openKey, returnFocusRef, fallbackFocusRef]);

  useEffect(() => {
    if (!isOpen || !canDeactivate) {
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
  }, [isOpen, canDeactivate, isSubmitting, onClose]);

  if (!isOpen || !canDeactivate) {
    return null;
  }

  async function handleConfirm() {
    if (isSubmitting) {
      return;
    }

    setErrorMessage('');
    setIsSubmitting(true);

    try {
      const response = await deactivateService(service.id);
      onSuccess(response?.data);
    } catch (error) {
      const parsed = extractApiError(
        error,
        'Unable to deactivate service. Please try again.'
      );
      setErrorMessage(parsed.message);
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
        className="modal-dialog modal-dialog-sm"
        role="dialog"
        aria-modal="true"
        aria-labelledby="deactivate-service-title"
        aria-describedby="deactivate-service-description"
      >
        <header className="modal-header">
          <div>
            <h2 id="deactivate-service-title" className="modal-title">
              Deactivate Service
            </h2>
            <p className="modal-subtitle">
              Confirm soft deactivation for this service.
            </p>
          </div>

          <button
            type="button"
            className="modal-close-btn"
            aria-label="Close deactivate service modal"
            onClick={onClose}
            disabled={isSubmitting}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </header>

        <div className="modal-body">
          {errorMessage && (
            <div className="alert alert-error" role="alert">
              <AlertCircle
                size={18}
                aria-hidden="true"
                className="alert-icon"
              />
              <span>{errorMessage}</span>
            </div>
          )}

          <div className="confirm-target-box">
            <div className="confirm-target-name">{service.name}</div>
            <div className="activity-badges">
              <StatusBadge value={service.environment} />
              <StatusBadge value="active" />
            </div>
          </div>

          <div
            id="deactivate-service-description"
            className="confirm-notice-box"
          >
            <AlertTriangle
              size={18}
              className="confirm-notice-icon"
              aria-hidden="true"
            />
            <div className="confirm-notice-text">
              <p>
                Deactivating this service is a <strong>soft status change</strong>{' '}
                (not deletion). Existing deployments, incidents, and audit logs
                remain intact.
              </p>
              <p>
                Once inactive, new deployments and incidents cannot be created
                for this service, and deactivation cannot be reversed through
                the application.
              </p>
            </div>
          </div>
        </div>

        <footer className="modal-footer">
          <button
            ref={cancelButtonRef}
            type="button"
            className="btn btn-secondary"
            onClick={onClose}
            disabled={isSubmitting}
          >
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-danger"
            onClick={handleConfirm}
            disabled={isSubmitting}
          >
            {isSubmitting ? (
              <>
                <Loader2 size={15} className="icon-spin" aria-hidden="true" />
                <span>Deactivating...</span>
              </>
            ) : (
              <span>Deactivate Service</span>
            )}
          </button>
        </footer>
      </div>
    </div>
  );
}

export default DeactivateServiceModal;
