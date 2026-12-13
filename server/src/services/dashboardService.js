const Service = require('../models/Service');
const Deployment = require('../models/Deployment');
const Incident = require('../models/Incident');
const {
  DEPLOYMENT_STATUSES,
  INCIDENT_STATUSES,
  INCIDENT_SEVERITIES,
} = require('../utils/constants');
const { serializeDeployment } = require('../utils/deploymentSerializer');
const { serializeIncident } = require('../utils/incidentSerializer');

function buildZeroedBuckets(keys) {
  const buckets = {};
  for (const key of keys) {
    buckets[key] = 0;
  }
  return buckets;
}

function emptyDeploymentsSummary() {
  return {
    total: 0,
    completed: 0,
    successRate: null,
    byStatus: buildZeroedBuckets(DEPLOYMENT_STATUSES),
  };
}

function emptyIncidentsSummary() {
  return {
    total: 0,
    active: 0,
    byStatus: buildZeroedBuckets(INCIDENT_STATUSES),
    bySeverity: buildZeroedBuckets(INCIDENT_SEVERITIES),
  };
}

function formatServicesSummary(serviceGroups) {
  let active = 0;
  let inactive = 0;

  for (const row of serviceGroups) {
    if (row._id === true) {
      active = row.count || 0;
    } else if (row._id === false) {
      inactive = row.count || 0;
    }
  }

  return {
    total: active + inactive,
    active,
    inactive,
  };
}

function formatDeploymentsSummary(deploymentGroups) {
  const byStatus = buildZeroedBuckets(DEPLOYMENT_STATUSES);

  for (const row of deploymentGroups) {
    if (Object.prototype.hasOwnProperty.call(byStatus, row._id)) {
      byStatus[row._id] = row.count || 0;
    }
  }

  const total =
    byStatus.pending +
    byStatus.in_progress +
    byStatus.successful +
    byStatus.failed;
  const completed = byStatus.successful + byStatus.failed;
  const successRate =
    completed > 0 ? Number(((byStatus.successful / completed) * 100).toFixed(2)) : null;

  return {
    total,
    completed,
    successRate,
    byStatus,
  };
}

function formatIncidentsSummary(statusGroups, severityGroups) {
  const byStatus = buildZeroedBuckets(INCIDENT_STATUSES);
  const bySeverity = buildZeroedBuckets(INCIDENT_SEVERITIES);

  for (const row of statusGroups) {
    if (Object.prototype.hasOwnProperty.call(byStatus, row._id)) {
      byStatus[row._id] = row.count || 0;
    }
  }

  for (const row of severityGroups) {
    if (Object.prototype.hasOwnProperty.call(bySeverity, row._id)) {
      bySeverity[row._id] = row.count || 0;
    }
  }

  const total =
    byStatus.open +
    byStatus.acknowledged +
    byStatus.investigating +
    byStatus.resolved +
    byStatus.closed;
  const active = byStatus.open + byStatus.acknowledged + byStatus.investigating;

  return {
    total,
    active,
    byStatus,
    bySeverity,
  };
}

async function resolveServiceIds(filter) {
  const query = Service.find(filter);
  const services =
    typeof query.select === 'function' ? await query.select('_id') : await query;
  return services.map((service) => service._id);
}

async function fetchRecent(Model, filter, limit) {
  let query = Model.find(filter);
  if (typeof query.sort === 'function') {
    query = query.sort({ createdAt: -1 });
  }
  if (query && typeof query.limit === 'function') {
    query = query.limit(limit);
  }
  return query;
}

/**
 * Computes read-only dashboard KPI metrics and recent activity lists.
 *
 * Visibility rules:
 * - Services: shared catalog visibility for all authenticated roles.
 * - Deployments & Incidents:
 *   - Admin & Viewer: global visibility (optionally filtered by `environment`).
 *   - Developer: restricted to Services owned by `currentUser._id` (and `environment` if provided).
 */
async function getDashboardSummary({ query, currentUser }) {
  const environment = query.environment || null;
  const recentLimit = query.recentLimit ?? 5;
  const isDeveloper = currentUser.role === 'developer';
  const scope = isDeveloper ? 'owned_services' : 'global';

  const serviceCatalogFilter = environment ? { environment } : {};
  const servicesPromise = Service.aggregate([
    { $match: serviceCatalogFilter },
    { $group: { _id: '$isActive', count: { $sum: 1 } } },
  ]);

  if (isDeveloper) {
    const ownedFilter = {
      owner: currentUser._id,
      ...(environment ? { environment } : {}),
    };

    const [serviceGroups, ownedServiceIds] = await Promise.all([
      servicesPromise,
      resolveServiceIds(ownedFilter),
    ]);

    const services = formatServicesSummary(serviceGroups);

    if (ownedServiceIds.length === 0) {
      return {
        scope,
        environment,
        services,
        deployments: emptyDeploymentsSummary(),
        incidents: emptyIncidentsSummary(),
        recentDeployments: [],
        recentIncidents: [],
      };
    }

    const deploymentFilter = {
      service: { $in: ownedServiceIds },
      ...(environment ? { environment } : {}),
    };
    const incidentFilter = {
      service: { $in: ownedServiceIds },
    };

    const [
      deploymentGroups,
      recentDeploymentDocs,
      incidentStatusGroups,
      incidentSeverityGroups,
      recentIncidentDocs,
    ] = await Promise.all([
      Deployment.aggregate([
        { $match: deploymentFilter },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]),
      fetchRecent(Deployment, deploymentFilter, recentLimit),
      Incident.aggregate([
        { $match: incidentFilter },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]),
      Incident.aggregate([
        { $match: incidentFilter },
        { $group: { _id: '$severity', count: { $sum: 1 } } },
      ]),
      fetchRecent(Incident, incidentFilter, recentLimit),
    ]);

    return {
      scope,
      environment,
      services,
      deployments: formatDeploymentsSummary(deploymentGroups),
      incidents: formatIncidentsSummary(
        incidentStatusGroups,
        incidentSeverityGroups
      ),
      recentDeployments: recentDeploymentDocs.map(serializeDeployment),
      recentIncidents: recentIncidentDocs.map(serializeIncident),
    };
  }

  // Admin & Viewer: global Deployment and Incident metrics (with optional environment filter)
  const deploymentFilter = environment ? { environment } : {};

  const serviceGroupsPromise = servicesPromise;
  const deploymentGroupsPromise = Deployment.aggregate([
    { $match: deploymentFilter },
    { $group: { _id: '$status', count: { $sum: 1 } } },
  ]);
  const recentDeploymentsPromise = fetchRecent(
    Deployment,
    deploymentFilter,
    recentLimit
  );

  // Incident has no `environment` field; resolve Service IDs in that environment first.
  const envServiceIdsPromise = environment
    ? resolveServiceIds({ environment })
    : Promise.resolve(null);

  const [serviceGroups, deploymentGroups, recentDeploymentDocs, envServiceIds] =
    await Promise.all([
      serviceGroupsPromise,
      deploymentGroupsPromise,
      recentDeploymentsPromise,
      envServiceIdsPromise,
    ]);

  let incidents = emptyIncidentsSummary();
  let recentIncidentDocs = [];

  if (!environment || (envServiceIds && envServiceIds.length > 0)) {
    const incidentFilter = environment
      ? { service: { $in: envServiceIds } }
      : {};

    const [statusGroups, severityGroups, recentIncidents] = await Promise.all([
      Incident.aggregate([
        { $match: incidentFilter },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]),
      Incident.aggregate([
        { $match: incidentFilter },
        { $group: { _id: '$severity', count: { $sum: 1 } } },
      ]),
      fetchRecent(Incident, incidentFilter, recentLimit),
    ]);

    incidents = formatIncidentsSummary(statusGroups, severityGroups);
    recentIncidentDocs = recentIncidents;
  }

  return {
    scope,
    environment,
    services: formatServicesSummary(serviceGroups),
    deployments: formatDeploymentsSummary(deploymentGroups),
    incidents,
    recentDeployments: recentDeploymentDocs.map(serializeDeployment),
    recentIncidents: recentIncidentDocs.map(serializeIncident),
  };
}

module.exports = {
  getDashboardSummary,
};
