import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  LayoutDashboard,
  LogOut,
  Menu,
  Rocket,
  ScrollText,
  Server,
  X,
} from 'lucide-react';
import { NavLink } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import StatusBadge from '../components/StatusBadge';

const MOBILE_BREAKPOINT_QUERY = '(max-width: 900px)';

function getIsMobileViewport() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia(MOBILE_BREAKPOINT_QUERY).matches;
}

function DashboardLayout({ title, subtitle, headerActions, children }) {
  const { user, logout } = useAuth();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [isMobileViewport, setIsMobileViewport] = useState(getIsMobileViewport);

  const menuButtonRef = useRef(null);
  const closeButtonRef = useRef(null);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return undefined;
    }

    const mediaQuery = window.matchMedia(MOBILE_BREAKPOINT_QUERY);
    setIsMobileViewport(mediaQuery.matches);

    function handleViewportChange(event) {
      setIsMobileViewport(event.matches);
      if (!event.matches) {
        setMobileNavOpen(false);
      }
    }

    mediaQuery.addEventListener('change', handleViewportChange);
    return () => mediaQuery.removeEventListener('change', handleViewportChange);
  }, []);

  useEffect(() => {
    if (!mobileNavOpen) {
      return undefined;
    }

    if (isMobileViewport) {
      closeButtonRef.current?.focus();
    }

    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        setMobileNavOpen(false);
        menuButtonRef.current?.focus();
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [mobileNavOpen, isMobileViewport]);

  function handleCloseMobileNav({ restoreFocus = false } = {}) {
    setMobileNavOpen(false);
    if (restoreFocus) {
      queueMicrotask(() => {
        menuButtonRef.current?.focus();
      });
    }
  }

  const isSidebarHidden = isMobileViewport && !mobileNavOpen;

  return (
    <div className="app-shell">
      {mobileNavOpen && (
        <div
          className="sidebar-backdrop"
          aria-hidden="true"
          onClick={() => handleCloseMobileNav({ restoreFocus: true })}
        />
      )}

      <aside
        id="dashboard-sidebar"
        className={`sidebar ${mobileNavOpen ? 'sidebar-open' : ''}`}
        aria-label="Sidebar navigation"
        aria-hidden={isSidebarHidden ? 'true' : undefined}
        inert={isSidebarHidden}
      >
        <div className="sidebar-header">
          <div className="sidebar-brand">
            <span className="sidebar-logo" aria-hidden="true">
              <Activity size={18} />
            </span>
            <div>
              <span className="sidebar-brand-name">DeployOps</span>
              <span className="sidebar-brand-sub">Cloud Operations</span>
            </div>
          </div>

          <button
            ref={closeButtonRef}
            type="button"
            className="sidebar-close-btn"
            aria-label="Close navigation menu"
            onClick={() => handleCloseMobileNav({ restoreFocus: true })}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <nav className="sidebar-nav" aria-label="Main navigation">
          <div className="sidebar-nav-section">Workspace</div>

          <NavLink
            to="/dashboard"
            onClick={() => handleCloseMobileNav()}
            className={({ isActive }) =>
              `nav-item ${isActive ? 'nav-item-active' : ''}`
            }
          >
            <LayoutDashboard size={17} aria-hidden="true" />
            <span>Dashboard</span>
          </NavLink>

          <div className="sidebar-nav-section sidebar-nav-section-spaced">
            Resources
          </div>

          <NavLink
            to="/services"
            onClick={() => handleCloseMobileNav()}
            className={({ isActive }) =>
              `nav-item ${isActive ? 'nav-item-active' : ''}`
            }
          >
            <Server size={17} aria-hidden="true" />
            <span>Services</span>
          </NavLink>

          <NavLink
            to="/deployments"
            onClick={() => handleCloseMobileNav()}
            className={({ isActive }) =>
              `nav-item ${isActive ? 'nav-item-active' : ''}`
            }
          >
            <Rocket size={17} aria-hidden="true" />
            <span>Deployments</span>
          </NavLink>

          <NavLink
            to="/incidents"
            onClick={() => handleCloseMobileNav()}
            className={({ isActive }) =>
              `nav-item ${isActive ? 'nav-item-active' : ''}`
            }
          >
            <AlertTriangle size={17} aria-hidden="true" />
            <span>Incidents</span>
          </NavLink>

          {user?.role === 'admin' && (
            <>
              <div className="sidebar-nav-section sidebar-nav-section-spaced">
                Administration
              </div>

              <NavLink
                to="/audit-logs"
                onClick={() => handleCloseMobileNav()}
                className={({ isActive }) =>
                  `nav-item ${isActive ? 'nav-item-active' : ''}`
                }
              >
                <ScrollText size={17} aria-hidden="true" />
                <span>Audit Logs</span>
              </NavLink>
            </>
          )}
        </nav>

        <div className="sidebar-footer">
          <div className="sidebar-user-card">
            <div className="sidebar-user-name">{user?.name || 'User'}</div>
            <div className="sidebar-user-email">{user?.email || ''}</div>
          </div>
        </div>
      </aside>

      <div className="app-main-wrap">
        <header className="topbar">
          <div className="topbar-left">
            <button
              ref={menuButtonRef}
              type="button"
              className="mobile-menu-btn"
              aria-label="Open navigation menu"
              aria-expanded={mobileNavOpen}
              aria-controls="dashboard-sidebar"
              onClick={() => setMobileNavOpen(true)}
            >
              <Menu size={20} aria-hidden="true" />
            </button>

            <div>
              <h1 className="topbar-title">{title}</h1>
              {subtitle && <p className="topbar-subtitle">{subtitle}</p>}
            </div>
          </div>

          <div className="topbar-right">
            {headerActions}

            <div className="user-summary" aria-label="Current signed-in user">
              <span className="user-summary-name">{user?.name}</span>
              {user?.role && <StatusBadge value={user.role} />}
            </div>

            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={logout}
            >
              <LogOut size={15} aria-hidden="true" />
              <span>Sign out</span>
            </button>
          </div>
        </header>

        <main className="app-content">{children}</main>
      </div>
    </div>
  );
}

export default DashboardLayout;
