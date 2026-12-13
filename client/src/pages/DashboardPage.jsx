import { useCallback, useEffect, useRef, useState } from 'react';
import axios from 'axios';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  GitCommit,
  RefreshCw,
  Rocket,
  Server,
} from 'lucide-react';
import DashboardLayout from '../layouts/DashboardLayout';
import BreakdownCard from '../components/BreakdownCard';
import DashboardSkeleton from '../components/DashboardSkeleton';
import KpiCard from '../components/KpiCard';
import StatusBadge from '../components/StatusBadge';
import { getDashboardSummary } from '../services/dashboardService';
import { listServices } from '../services/serviceService';
import { extractApiError } from '../utils/apiHelpers';
import {
  DEPLOYMENT_STATUSES,
  ENVIRONMENTS,
  INCIDENT_SEVERITIES,
  INCIDENT_STATUSES,
} from '../utils/constants';
import {
  formatDateTime,
  formatLabel,
  formatShortSha,
  resolveServiceName,
} from '../utils/formatters';

const ENVIRONMENT_OPTIONS = [
  { value: 'all', label: 'All environments' },
  ...ENVIRONMENTS.map((env) => ({ value: env, label: formatLabel(env) })),
];

const DEPLOYMENT_TONES = {
  pending: 'neutral',
  in_progress: 'info',
  successful: 'success',
  failed: 'danger',
};

const INCIDENT_STATUS_TONES = {
  open: 'danger',
  acknowledged: 'warning',
  investigating: 'info',
  resolved: 'success',
  closed: 'neutral',
};

const INCIDENT_SEVERITY_TONES = {
  low: 'neutral',
  medium: 'warning',
  high: 'orange',
  critical: 'danger',
};

function DashboardPage() {
  const [selectedEnvironment, setSelectedEnvironment] = useState('all');
  const [summary, setSummary] = useState(null);
  const [servicesMap, setServicesMap] = useState({});
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState(null);

  const requestIdRef = useRef(0);
  const activeControllerRef = useRef(null);

  const loadServicesCatalog = useCallback(async (signal) => {
    try {
      const firstPage = await listServices({ page: 1, limit: 100 }, { signal });
      const allServices = [...(firstPage?.data || [])];
      const totalPages = firstPage?.pagination?.pages || 1;

      if (totalPages > 1) {
        const pageRequests = [];
        for (let page = 2; page <= totalPages; page += 1) {
          pageRequests.push(listServices({ page, limit: 100 }, { signal }));
        }
        const remainingPages = await Promise.all(pageRequests);
        for (const pageResult of remainingPages) {
          if (Array.isArray(pageResult?.data)) {
            allServices.push(...pageResult.data);
          }
        }
      }

      if (signal.aborted) {
        return;
      }

      const map = {};
      for (const svc of allServices) {
        if (svc?.id) {
          map[String(svc.id)] = svc;
        }
      }
      setServicesMap(map);
    } catch {
      // Non-fatal: recent items gracefully fall back when service catalog cannot be resolved.
    }
  }, []);

  const fetchDashboard = useCallback(async (environmentValue) => {
    if (activeControllerRef.current) {
      activeControllerRef.current.abort();
    }

    const controller = new AbortController();
    activeControllerRef.current = controller;
    const requestId = ++requestIdRef.current;

    setIsLoading(true);
    setError(null);
    setSummary(null);

    try {
      const queryParams =
        environmentValue === 'all' ? {} : { environment: environmentValue };
      const response = await getDashboardSummary(queryParams, {
        signal: controller.signal,
      });

      if (requestIdRef.current !== requestId || controller.signal.aborted) {
        return;
      }

      setSummary(response?.data || null);
      setError(null);
    } catch (err) {
      if (
        axios.isCancel(err) ||
        err?.code === 'ERR_CANCELED' ||
        requestIdRef.current !== requestId
      ) {
        return;
      }

      setSummary(null);
      setError(
        extractApiError(err, 'Unable to load dashboard summary. Please retry.')
      );
    } finally {
      if (requestIdRef.current === requestId) {
        setIsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const catalogController = new AbortController();
    loadServicesCatalog(catalogController.signal);
    return () => catalogController.abort();
  }, [loadServicesCatalog]);

  useEffect(() => {
    fetchDashboard(selectedEnvironment);
    return () => {
      if (activeControllerRef.current) {
        activeControllerRef.current.abort();
      }
    };
  }, [selectedEnvironment, fetchDashboard]);

  function handleEnvironmentSelect(envValue) {
    if (envValue === selectedEnvironment && !error) {
      return;
    }
    setSelectedEnvironment(envValue);
  }

  function handleRetry() {
    if (Object.keys(servicesMap).length === 0) {
      const controller = new AbortController();
      loadServicesCatalog(controller.signal);
    }
    fetchDashboard(selectedEnvironment);
  }

  const deploymentBreakdownItems = summary
    ? DEPLOYMENT_STATUSES.map((status) => ({
        key: status,
        label: formatLabel(status),
        count: summary.deployments.byStatus[status] ?? 0,
        tone: DEPLOYMENT_TONES[status],
      }))
    : [];

  const incidentSeverityItems = summary
    ? INCIDENT_SEVERITIES.map((severity) => ({
        key: severity,
        label: formatLabel(severity),
        count: summary.incidents.bySeverity[severity] ?? 0,
        tone: INCIDENT_SEVERITY_TONES[severity],
      }))
    : [];

  const incidentStatusItems = summary
    ? INCIDENT_STATUSES.map((status) => ({
        key: status,
        label: formatLabel(status),
        count: summary.incidents.byStatus[status] ?? 0,
        tone: INCIDENT_STATUS_TONES[status],
      }))
    : [];

  const successRateDisplay =
    summary?.deployments?.successRate === null ||
    summary?.deployments?.successRate === undefined
      ? 'Not available'
      : `${summary.deployments.successRate}%`;

  const successRateSubtitle =
    !summary || summary.deployments.completed === 0
      ? 'No completed deployments yet'
      : `${summary.deployments.byStatus.successful} of ${summary.deployments.completed} completed`;

  const scopeNotice =
    summary?.scope === 'owned_services'
      ? 'Showing deployments and incidents for your owned services (shared service catalog counts).'
      : 'Showing global workspace metrics across all services, deployments, and incidents.';

  return (
    <DashboardLayout
      title="Dashboard"
      subtitle="Deployment reliability and incident overview"
      headerActions={
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={handleRetry}
          disabled={isLoading}
          aria-label="Refresh dashboard metrics"
        >
          <RefreshCw
            size={14}
            className={isLoading ? 'icon-spin' : ''}
            aria-hidden="true"
          />
          <span>Refresh</span>
        </button>
      }
    >
      <div className="dashboard-toolbar">
        <div
          className="env-filter-group"
          role="group"
          aria-label="Filter dashboard by environment"
        >
          {ENVIRONMENT_OPTIONS.map((option) => {
            const active = selectedEnvironment === option.value;
            return (
              <button
                key={option.value}
                type="button"
                aria-pressed={active}
                className={`env-filter-btn ${active ? 'env-filter-btn-active' : ''}`}
                onClick={() => handleEnvironmentSelect(option.value)}
              >
                {option.label}
              </button>
            );
          })}
        </div>

        {summary && !isLoading && !error && (
          <div className="scope-indicator" role="note">
            <span className="badge badge-neutral">
              {summary.scope === 'owned_services'
                ? 'Owned services'
                : 'Global scope'}
            </span>
            <span className="scope-text">{scopeNotice}</span>
          </div>
        )}
      </div>

      {isLoading && <DashboardSkeleton />}

      {!isLoading && error && (
        <section className="dashboard-error-card" role="alert">
          <div className="dashboard-error-content">
            <AlertCircle
              size={24}
              className="dashboard-error-icon"
              aria-hidden="true"
            />
            <div>
              <h2 className="dashboard-error-title">
                Unable to load dashboard data
              </h2>
              <p className="dashboard-error-message">{error.message}</p>
            </div>
          </div>
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleRetry}
          >
            Retry
          </button>
        </section>
      )}

      {!isLoading && !error && summary && (
        <div className="dashboard-sections">
          <section className="kpi-grid" aria-label="Key performance indicators">
            <KpiCard
              title="Total Services"
              value={summary.services.total}
              icon={Server}
              meta={
                <div className="kpi-pill-row">
                  <span className="kpi-pill kpi-pill-success">
                    Active: <strong>{summary.services.active}</strong>
                  </span>
                  <span className="kpi-pill kpi-pill-neutral">
                    Inactive: <strong>{summary.services.inactive}</strong>
                  </span>
                </div>
              }
            />

            <KpiCard
              title="Total Deployments"
              value={summary.deployments.total}
              subtitle={`${summary.deployments.completed} completed · ${summary.deployments.byStatus.in_progress} in progress`}
              icon={Rocket}
            />

            <KpiCard
              title="Deployment Success Rate"
              value={successRateDisplay}
              subtitle={successRateSubtitle}
              icon={CheckCircle2}
            />

            <KpiCard
              title="Active Incidents"
              value={summary.incidents.active}
              subtitle={`Open, acknowledged & investigating · ${summary.incidents.total} total`}
              icon={AlertTriangle}
            />
          </section>

          <section
            className="breakdown-grid"
            aria-label="Status and severity breakdowns"
          >
            <BreakdownCard
              title="Deployment Status"
              subtitle="Distribution across release lifecycle"
              total={summary.deployments.total}
              items={deploymentBreakdownItems}
            />

            <BreakdownCard
              title="Incident Severity"
              subtitle="Distribution by impact severity"
              total={summary.incidents.total}
              items={incidentSeverityItems}
            />

            <BreakdownCard
              title="Incident Status"
              subtitle="Open through closed lifecycle"
              total={summary.incidents.total}
              items={incidentStatusItems}
            />
          </section>

          <section className="recent-grid" aria-label="Recent activity">
            <div className="panel-card">
              <header className="panel-header">
                <div>
                  <h2 className="panel-title">Recent Deployments</h2>
                  <p className="panel-subtitle">Latest release attempts</p>
                </div>
                <span className="panel-total">
                  {summary.recentDeployments.length} shown
                </span>
              </header>

              {summary.recentDeployments.length === 0 ? (
                <div className="empty-state">
                  <Rocket size={24} className="empty-icon" aria-hidden="true" />
                  <p className="empty-title">No deployments recorded</p>
                  <p className="empty-subtitle">
                    {selectedEnvironment === 'all'
                      ? 'Deployments matching your access scope will appear here.'
                      : `No deployments found in ${formatLabel(selectedEnvironment)}.`}
                  </p>
                </div>
              ) : (
                <ul className="activity-list">
                  {summary.recentDeployments.map((deployment) => (
                    <li key={deployment.id} className="activity-item">
                      <div className="activity-main">
                        <div className="activity-title-row">
                          <span className="activity-primary">
                            {resolveServiceName(deployment.service, servicesMap)}
                          </span>
                          <span className="activity-version">
                            {deployment.version}
                          </span>
                        </div>

                        <div className="activity-meta-row">
                          <span className="activity-code">
                            <GitCommit size={13} aria-hidden="true" />
                            <span>{formatShortSha(deployment.commitSha)}</span>
                          </span>
                          <span>·</span>
                          <span>{deployment.branch || 'main'}</span>
                          <span>·</span>
                          <time dateTime={deployment.createdAt}>
                            {formatDateTime(deployment.createdAt)}
                          </time>
                        </div>
                      </div>

                      <div className="activity-badges">
                        <StatusBadge value={deployment.environment} />
                        <StatusBadge value={deployment.status} />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="panel-card">
              <header className="panel-header">
                <div>
                  <h2 className="panel-title">Recent Incidents</h2>
                  <p className="panel-subtitle">Latest service disruptions</p>
                </div>
                <span className="panel-total">
                  {summary.recentIncidents.length} shown
                </span>
              </header>

              {summary.recentIncidents.length === 0 ? (
                <div className="empty-state">
                  <AlertTriangle
                    size={24}
                    className="empty-icon"
                    aria-hidden="true"
                  />
                  <p className="empty-title">No incidents recorded</p>
                  <p className="empty-subtitle">
                    {selectedEnvironment === 'all'
                      ? 'Incidents matching your access scope will appear here.'
                      : `No incidents found in ${formatLabel(selectedEnvironment)}.`}
                  </p>
                </div>
              ) : (
                <ul className="activity-list">
                  {summary.recentIncidents.map((incident) => {
                    const timestamp = incident.startedAt || incident.createdAt;
                    return (
                      <li key={incident.id} className="activity-item">
                        <div className="activity-main">
                          <div className="activity-title-row">
                            <span className="activity-primary">
                              {incident.title}
                            </span>
                          </div>

                          <div className="activity-meta-row">
                            <span>
                              {resolveServiceName(incident.service, servicesMap)}
                            </span>
                            <span>·</span>
                            <time dateTime={timestamp}>
                              {formatDateTime(timestamp)}
                            </time>
                          </div>
                        </div>

                        <div className="activity-badges">
                          <StatusBadge value={incident.severity} />
                          <StatusBadge value={incident.status} />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </section>
        </div>
      )}
    </DashboardLayout>
  );
}

export default DashboardPage;
