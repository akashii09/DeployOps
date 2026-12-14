import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import axios from 'axios';
import { AlertCircle, Info, Loader2, UserCheck, X } from 'lucide-react';
import { updateIncident } from '../../services/incidentService';
import { listActiveDevelopers } from '../../services/userService';
import { extractApiError } from '../../utils/apiHelpers';

const OBJECT_ID_REGEX = /^[a-fA-F0-9]{24}$/;

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const INITIAL_DIRECTORY_STATE = Object.freeze({
  items: [],
  isLoading: false,
  error: '',
});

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

function IncidentAssignModal({
  isOpen,
  incident,
  onClose,
  onSuccess,
  onDevelopersLoaded,
  isAdmin = false,
  returnFocusRef,
  fallbackFocusRef,
}) {
  const [selectedAssigneeId, setSelectedAssigneeId] = useState('');
  const [baselineAssigneeId, setBaselineAssigneeId] = useState('');
  const [fieldError, setFieldError] = useState('');
  const [formError, setFormError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [directoryState, setDirectoryState] = useState(INITIAL_DIRECTORY_STATE);

  const dialogRef = useRef(null);
  const closeButtonRef = useRef(null);
  const selectRef = useRef(null);
  const wasOpenRef = useRef(false);
  const lastSessionKeyRef = useRef('');
  const shouldFocusSelectOnReadyRef = useRef(false);
  const controllerRef = useRef(null);
  const requestIdRef = useRef(0);
  const submitInFlightRef = useRef(false);
  const activeIncidentIdRef = useRef(incident?.id ? String(incident.id) : '');

  const currentAssigneeId = incident?.assignedTo
    ? String(incident.assignedTo)
    : '';
  const currentAssigneeIdRef = useRef(currentAssigneeId);
  currentAssigneeIdRef.current = currentAssigneeId;

  useEffect(() => {
    activeIncidentIdRef.current = incident?.id ? String(incident.id) : '';
  }, [incident?.id]);

  const loadDirectory = useCallback(async () => {
    if (!isAdmin) {
      return;
    }

    if (controllerRef.current) {
      controllerRef.current.abort();
      controllerRef.current = null;
    }

    const controller = new AbortController();
    controllerRef.current = controller;
    const requestId = ++requestIdRef.current;

    setDirectoryState((prev) => ({
      items: prev.items,
      isLoading: true,
      error: '',
    }));

    try {
      const response = await listActiveDevelopers({
        signal: controller.signal,
      });

      if (requestIdRef.current !== requestId || controller.signal.aborted) {
        return;
      }

      const activeDevelopers = (
        Array.isArray(response?.data) ? response.data : []
      ).filter((dev) => dev?.id && OBJECT_ID_REGEX.test(String(dev.id)));

      setDirectoryState({
        items: activeDevelopers,
        isLoading: false,
        error: '',
      });

      if (onDevelopersLoaded) {
        onDevelopersLoaded(activeDevelopers);
      }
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
        'Unable to load active developers. Please try again.'
      );
      setDirectoryState({
        items: [],
        isLoading: false,
        error: parsed.message,
      });
    }
  }, [isAdmin, onDevelopersLoaded]);

  useEffect(() => {
    const activeKey =
      isOpen && isAdmin && incident?.id ? String(incident.id) : '';

    if (isOpen && isAdmin && incident?.id) {
      const isNewOpen = !wasOpenRef.current;
      const isChangedTarget = lastSessionKeyRef.current !== activeKey;
      let focusTimer = null;

      if (isNewOpen || isChangedTarget) {
        const initialAssigneeId = currentAssigneeIdRef.current;
        wasOpenRef.current = true;
        lastSessionKeyRef.current = activeKey;
        submitInFlightRef.current = false;
        shouldFocusSelectOnReadyRef.current = true;
        setSelectedAssigneeId(initialAssigneeId);
        setBaselineAssigneeId(initialAssigneeId);
        setFieldError('');
        setFormError('');
        setIsSubmitting(false);
        loadDirectory();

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
    isAdmin,
    incident?.id,
    loadDirectory,
    returnFocusRef,
    fallbackFocusRef,
  ]);

  const isSelectDisabled =
    isSubmitting ||
    directoryState.isLoading ||
    Boolean(directoryState.error) ||
    (!currentAssigneeId && directoryState.items.length === 0);

  useEffect(() => {
    if (
      !isOpen ||
      !isAdmin ||
      isSelectDisabled ||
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
  }, [isOpen, isAdmin, isSelectDisabled]);

  useEffect(() => {
    if (!isOpen || !isAdmin) {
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
  }, [isOpen, isAdmin, isSubmitting, onClose]);

  useEffect(() => {
    return () => {
      if (controllerRef.current) {
        controllerRef.current.abort();
      }
    };
  }, []);

  const currentDeveloperInDirectory = useMemo(() => {
    if (!currentAssigneeId) {
      return null;
    }
    return (
      directoryState.items.find(
        (dev) => String(dev.id) === currentAssigneeId
      ) || null
    );
  }, [directoryState.items, currentAssigneeId]);

  if (!isOpen || !isAdmin || !incident?.id) {
    return null;
  }

  const isCurrentAssigneeUnavailable = Boolean(
    currentAssigneeId &&
      !directoryState.isLoading &&
      !directoryState.error &&
      !currentDeveloperInDirectory
  );

  const isEmptyDirectory =
    !directoryState.isLoading &&
    !directoryState.error &&
    directoryState.items.length === 0;

  const hasExternalAssignmentChange = baselineAssigneeId !== currentAssigneeId;
  const isUnchanged = selectedAssigneeId === currentAssigneeId;
  const isSelectedUnavailableStale = Boolean(
    selectedAssigneeId &&
      !directoryState.isLoading &&
      !directoryState.error &&
      selectedAssigneeId !== currentAssigneeId &&
      !directoryState.items.some(
        (dev) => String(dev.id) === selectedAssigneeId
      )
  );
  const canKeepCurrentSelection =
    selectedAssigneeId === '' ||
    directoryState.items.some((dev) => String(dev.id) === selectedAssigneeId);

  function focusSelectOrClose() {
    setTimeout(() => {
      if (selectRef.current?.isConnected && !selectRef.current.disabled) {
        selectRef.current.focus();
      } else if (closeButtonRef.current?.isConnected) {
        closeButtonRef.current.focus();
      }
    }, 0);
  }

  function handleSyncLatestAssignee() {
    setBaselineAssigneeId(currentAssigneeId);
    setSelectedAssigneeId(currentAssigneeId);
    setFieldError('');
    setFormError('');
    focusSelectOrClose();
  }

  function handleAcknowledgeConflict() {
    if (!canKeepCurrentSelection) {
      return;
    }
    setBaselineAssigneeId(currentAssigneeId);
    setFieldError('');
    setFormError('');
    focusSelectOrClose();
  }

  async function handleSubmit(event) {
    event.preventDefault();

    if (
      !isAdmin ||
      !incident?.id ||
      submitInFlightRef.current ||
      isSubmitting ||
      directoryState.isLoading ||
      Boolean(directoryState.error)
    ) {
      return;
    }

    if (hasExternalAssignmentChange) {
      setFormError(
        'The current assignee changed while this dialog was open. Review the latest assignee above and sync or confirm before saving.'
      );
      return;
    }

    if (isUnchanged) {
      setFieldError('Select a different active developer or Unassigned.');
      selectRef.current?.focus();
      return;
    }

    const nextAssignee = selectedAssigneeId
      ? String(selectedAssigneeId).trim()
      : null;

    let selectedDeveloper = null;
    if (nextAssignee !== null) {
      if (!OBJECT_ID_REGEX.test(nextAssignee)) {
        setFieldError('Selected assignee has an invalid identifier.');
        selectRef.current?.focus();
        return;
      }

      selectedDeveloper = directoryState.items.find(
        (dev) => String(dev.id) === nextAssignee
      );
      if (!selectedDeveloper) {
        setFieldError('Selected user is not an active developer.');
        selectRef.current?.focus();
        return;
      }
    }

    const targetIncidentId = String(incident.id);
    submitInFlightRef.current = true;
    setFieldError('');
    setFormError('');
    setIsSubmitting(true);

    try {
      // Preserve explicit `null` when unassigning via PATCH /api/incidents/:id.
      const response = await updateIncident(targetIncidentId, {
        assignedTo: nextAssignee,
      });

      if (activeIncidentIdRef.current !== targetIncidentId) {
        return;
      }

      onSuccess(response?.data || null, nextAssignee, selectedDeveloper);
    } catch (error) {
      if (activeIncidentIdRef.current !== targetIncidentId) {
        return;
      }

      const parsed = extractApiError(
        error,
        'Unable to update incident assignee. Please try again.'
      );
      if (parsed.fieldErrors?.assignedTo) {
        setFieldError(parsed.fieldErrors.assignedTo);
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
        aria-labelledby="assign-incident-modal-title"
        aria-describedby="assign-incident-modal-subtitle"
        onMouseDown={() => {
          shouldFocusSelectOnReadyRef.current = false;
        }}
      >
        <header className="modal-header">
          <div>
            <h2 id="assign-incident-modal-title" className="modal-title">
              Change Assignee
            </h2>
            <p id="assign-incident-modal-subtitle" className="modal-subtitle">
              Assign this incident to an active developer or unassign it.
            </p>
          </div>

          <button
            ref={closeButtonRef}
            type="button"
            className="modal-close-btn"
            aria-label="Close change assignee modal"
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
              <span className="deployment-derived-label">Current assignee:</span>
              {!currentAssigneeId ? (
                <span>Unassigned</span>
              ) : currentDeveloperInDirectory ? (
                <strong>
                  {currentDeveloperInDirectory.name} (
                  {currentDeveloperInDirectory.email})
                </strong>
              ) : (
                <span>
                  {formatShortId(currentAssigneeId)}
                  {isCurrentAssigneeUnavailable
                    ? ' (Unavailable / Inactive)'
                    : ''}
                </span>
              )}
            </div>

            {directoryState.error && (
              <div className="panel-error-box" role="alert">
                <div className="panel-error-content">
                  <AlertCircle
                    size={18}
                    className="dashboard-error-icon"
                    aria-hidden="true"
                  />
                  <span>{directoryState.error}</span>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary btn-xs"
                  onClick={loadDirectory}
                  disabled={directoryState.isLoading || isSubmitting}
                >
                  Retry
                </button>
              </div>
            )}

            {hasExternalAssignmentChange && (
              <div className="info-banner info-banner-warning" role="alert">
                <Info
                  size={18}
                  className="info-banner-icon"
                  aria-hidden="true"
                />
                <div className="info-banner-body">
                  <strong>Assignee updated in background</strong>
                  <p>
                    This incident&apos;s current assignee changed while the
                    dialog was open. Review the updated assignee above before
                    saving.
                  </p>
                  <div className="incident-assignee-actions incident-assignee-error">
                    <button
                      type="button"
                      className="btn btn-secondary btn-xs"
                      onClick={handleSyncLatestAssignee}
                      disabled={isSubmitting}
                    >
                      Use Latest Assignee
                    </button>
                    {canKeepCurrentSelection && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-xs"
                        onClick={handleAcknowledgeConflict}
                        disabled={isSubmitting}
                      >
                        Keep My Selection
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {isCurrentAssigneeUnavailable && (
              <div className="info-banner info-banner-warning" role="note">
                <Info
                  size={18}
                  className="info-banner-icon"
                  aria-hidden="true"
                />
                <div className="info-banner-body">
                  <strong>Current assignee unavailable in active directory</strong>
                  <p>
                    The assigned user ({formatShortId(currentAssigneeId)}) is
                    inactive or no longer an active developer. Keep it unchanged
                    or select an active developer or Unassigned.
                  </p>
                </div>
              </div>
            )}

            {isEmptyDirectory && !isCurrentAssigneeUnavailable && (
              <div className="info-banner info-banner-warning" role="note">
                <Info
                  size={18}
                  className="info-banner-icon"
                  aria-hidden="true"
                />
                <div className="info-banner-body">
                  <strong>No active developers available</strong>
                  <p>
                    {currentAssigneeId
                      ? 'You can unassign this incident or retry loading later.'
                      : 'Active developer accounts are required to assign an incident.'}
                  </p>
                </div>
              </div>
            )}

            <div className="form-field">
              <label htmlFor="assign-incident-select" className="form-label">
                Assigned Developer
              </label>
              <select
                ref={selectRef}
                id="assign-incident-select"
                name="assignedTo"
                className={`form-select form-select-full ${fieldError ? 'form-input-error' : ''}`}
                value={selectedAssigneeId}
                onChange={(event) => {
                  setSelectedAssigneeId(event.target.value);
                  if (fieldError) {
                    setFieldError('');
                  }
                  if (formError) {
                    setFormError('');
                  }
                }}
                aria-invalid={Boolean(fieldError)}
                aria-describedby={
                  fieldError ? 'assign-incident-error' : 'assign-incident-hint'
                }
                disabled={isSelectDisabled}
              >
                {directoryState.isLoading && (
                  <option value={selectedAssigneeId}>
                    Loading active developers...
                  </option>
                )}

                {!directoryState.isLoading && (
                  <>
                    <option value="">Unassigned</option>
                    {isCurrentAssigneeUnavailable && (
                      <option value={currentAssigneeId} disabled>
                        Current ({formatShortId(currentAssigneeId)}) —
                        Unavailable / Inactive
                      </option>
                    )}
                    {isSelectedUnavailableStale && (
                      <option value={selectedAssigneeId} disabled>
                        Previous ({formatShortId(selectedAssigneeId)}) —
                        Unavailable / Inactive
                      </option>
                    )}
                    {directoryState.items.map((dev) => {
                      const isCurrent = String(dev.id) === currentAssigneeId;
                      return (
                        <option key={dev.id} value={dev.id}>
                          {dev.name} ({dev.email})
                          {isCurrent ? ' [Current]' : ''}
                        </option>
                      );
                    })}
                  </>
                )}
              </select>

              {fieldError ? (
                <p id="assign-incident-error" className="form-error">
                  {fieldError}
                </p>
              ) : (
                <p id="assign-incident-hint" className="form-hint">
                  Only active developer accounts are eligible for assignment.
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
                directoryState.isLoading ||
                Boolean(directoryState.error) ||
                hasExternalAssignmentChange ||
                isUnchanged
              }
            >
              {isSubmitting ? (
                <>
                  <Loader2 size={15} className="icon-spin" aria-hidden="true" />
                  <span>Saving...</span>
                </>
              ) : (
                <>
                  <UserCheck size={15} aria-hidden="true" />
                  <span>
                    {selectedAssigneeId ? 'Save Assignee' : 'Unassign Incident'}
                  </span>
                </>
              )}
            </button>
          </footer>
        </form>
      </div>
    </div>
  );
}

export default IncidentAssignModal;
