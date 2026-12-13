import { Loader2 } from 'lucide-react';
import { Navigate, Outlet } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';

function PublicOnlyRoute({ children }) {
  const { isAuthenticated, isLoading } = useAuth();

  if (isLoading) {
    return (
      <div className="state-screen" role="status" aria-live="polite">
        <div className="state-card">
          <Loader2 className="icon-spin state-icon" size={28} aria-hidden="true" />
          <h1 className="state-title">Loading DeployOps</h1>
          <p className="state-message">Checking your session status...</p>
        </div>
      </div>
    );
  }

  if (isAuthenticated) {
    return <Navigate to="/dashboard" replace />;
  }

  return children || <Outlet />;
}

export default PublicOnlyRoute;
