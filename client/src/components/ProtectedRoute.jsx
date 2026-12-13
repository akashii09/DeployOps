import { AlertTriangle, Loader2, ShieldAlert } from 'lucide-react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';

function ProtectedRoute({ children }) {
  const {
    isAuthenticated,
    isLoading,
    initializationError,
    retrySessionInitialization,
    logout,
  } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return (
      <div className="state-screen" role="status" aria-live="polite">
        <div className="state-card">
          <Loader2 className="icon-spin state-icon" size={28} aria-hidden="true" />
          <h1 className="state-title">Restoring session</h1>
          <p className="state-message">
            Verifying your DeployOps credentials...
          </p>
        </div>
      </div>
    );
  }

  if (initializationError) {
    const isRestricted = initializationError.type === 'restricted';

    return (
      <div className="state-screen" role="alert">
        <div className="state-card">
          {isRestricted ? (
            <ShieldAlert
              className="state-icon state-icon-danger"
              size={30}
              aria-hidden="true"
            />
          ) : (
            <AlertTriangle
              className="state-icon state-icon-warning"
              size={30}
              aria-hidden="true"
            />
          )}
          <h1 className="state-title">
            {isRestricted
              ? 'Account access restricted'
              : 'Unable to verify session'}
          </h1>
          <p className="state-message">{initializationError.message}</p>
          <div className="state-actions">
            {!isRestricted && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={retrySessionInitialization}
              >
                Retry
              </button>
            )}
            <button
              type="button"
              className={isRestricted ? 'btn btn-primary' : 'btn btn-secondary'}
              onClick={logout}
            >
              Sign out
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  return children || <Outlet />;
}

export default ProtectedRoute;
