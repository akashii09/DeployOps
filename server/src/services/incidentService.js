const Incident = require('../models/Incident');
const IncidentTimeline = require('../models/IncidentTimeline');
const Deployment = require('../models/Deployment');
const Service = require('../models/Service');
const User = require('../models/User');
const ApiError = require('../utils/ApiError');
const {
  serializeIncident,
  serializeTimelineEntry,
} = require('../utils/incidentSerializer');
const { recordAuditLog } = require('./auditService');
const { runInTransaction } = require('../utils/transaction');

function extractCreatedDoc(result) {
  return Array.isArray(result) ? result[0] : result;
}

const MAX_TIMELINE_ENTRIES = 100;

const ALLOWED_INCIDENT_TRANSITIONS = Object.freeze({
  open: ['acknowledged', 'investigating'],
  acknowledged: ['investigating'],
  investigating: ['resolved'],
  resolved: ['open', 'closed'],
  closed: [],
});

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function requireService(serviceId) {
  const service = await Service.findById(serviceId);
  if (!service) {
    throw new ApiError(404, 'Service not found');
  }
  return service;
}

async function requireIncident(incidentId) {
  const incident = await Incident.findById(incidentId);
  if (!incident) {
    throw new ApiError(404, 'Incident not found');
  }
  return incident;
}

/**
 * Enforces service ownership for Developers.
 * Assignment (`assignedTo`) never bypasses service ownership.
 */
function assertServiceOwnership(service, currentUser, actionLabel) {
  if (currentUser.role === 'admin') {
    return;
  }

  if (String(service.owner) !== String(currentUser._id)) {
    throw new ApiError(
      403,
      `You do not have permission to ${actionLabel} for this service`
    );
  }
}

/**
 * Validates that an assignee exists, is active, and has the `developer` role.
 */
async function resolveEligibleAssignee(assigneeId) {
  const assignee = await User.findById(assigneeId);
  if (!assignee) {
    throw new ApiError(404, 'Assigned user not found');
  }
  if (!assignee.isActive) {
    throw new ApiError(400, 'Assigned user is inactive');
  }
  if (assignee.role !== 'developer') {
    throw new ApiError(400, 'Assigned user must be an active developer');
  }
  return assignee;
}

/**
 * Validates that an optional deployment exists and belongs to the target service.
 */
async function resolveServiceDeployment(deploymentId, serviceId) {
  const deployment = await Deployment.findById(deploymentId);
  if (!deployment) {
    throw new ApiError(404, 'Deployment not found');
  }
  if (String(deployment.service) !== String(serviceId)) {
    throw new ApiError(
      400,
      'Deployment does not belong to the specified service'
    );
  }
  return deployment;
}

/**
 * Creates an incident, records a `created` IncidentTimeline entry, and writes
 * a `INCIDENT_CREATED` AuditLog event.
 */
async function createIncident({ data, currentUser, ipAddress }) {
  const service = await requireService(data.service);

  if (!service.isActive) {
    throw new ApiError(400, 'Cannot create incident for an inactive service');
  }

  assertServiceOwnership(service, currentUser, 'create an incident');

  let linkedDeployment = null;
  if (data.deployment) {
    linkedDeployment = await resolveServiceDeployment(
      data.deployment,
      service._id
    );
  }

  let assigneeId = null;
  if (data.assignedTo) {
    if (
      currentUser.role !== 'admin' &&
      String(data.assignedTo) !== String(currentUser._id)
    ) {
      throw new ApiError(
        403,
        'Only admins can assign another user when creating an incident'
      );
    }

    const assignee = await resolveEligibleAssignee(data.assignedTo);
    assigneeId = assignee._id;
  }

  return runInTransaction(async (session) => {
    const incident = extractCreatedDoc(
      await Incident.create(
        [
          {
            title: data.title,
            description: data.description,
            service: service._id,
            deployment: linkedDeployment ? linkedDeployment._id : null,
            severity: data.severity,
            status: 'open',
            reportedBy: currentUser._id,
            assignedTo: assigneeId,
            startedAt: new Date(),
            resolvedAt: null,
            resolutionSummary: '',
          },
        ],
        { session }
      )
    );

    await IncidentTimeline.create(
      [
        {
          incident: incident._id,
          eventType: 'created',
          message: `Incident created with severity '${incident.severity}'`,
          author: currentUser._id,
          previousStatus: null,
          newStatus: 'open',
          metadata: {
            severity: incident.severity,
            service: String(incident.service),
            ...(incident.deployment
              ? { deployment: String(incident.deployment) }
              : {}),
            ...(incident.assignedTo
              ? { assignedTo: String(incident.assignedTo) }
              : {}),
          },
        },
      ],
      { session }
    );

    await recordAuditLog({
      actor: currentUser._id,
      actorType: 'user',
      action: 'INCIDENT_CREATED',
      targetModel: 'Incident',
      targetId: incident._id,
      status: 'success',
      ipAddress,
      metadata: {
        service: String(incident.service),
        severity: incident.severity,
        status: incident.status,
        ...(incident.deployment
          ? { deployment: String(incident.deployment) }
          : {}),
        ...(incident.assignedTo
          ? { assignedTo: String(incident.assignedTo) }
          : {}),
      },
      session,
    });

    return serializeIncident(incident);
  });
}

/**
 * Lists incidents with pagination, filtering, escaped-regex search, and sorting.
 * Developers are restricted to incidents belonging to services they own;
 * Admins and Viewers retain global read access.
 */
async function listIncidents({ query, currentUser }) {
  const {
    page = 1,
    limit = 10,
    service,
    severity,
    status,
    assignedTo,
    reportedBy,
    search,
    sortBy = 'createdAt',
    sortOrder = 'desc',
  } = query;

  const filter = {};
  if (severity) {
    filter.severity = severity;
  }
  if (status) {
    filter.status = status;
  }
  if (assignedTo) {
    filter.assignedTo = assignedTo;
  }
  if (reportedBy) {
    filter.reportedBy = reportedBy;
  }
  if (search) {
    const safePattern = escapeRegex(search);
    filter.$or = [
      { title: { $regex: safePattern, $options: 'i' } },
      { description: { $regex: safePattern, $options: 'i' } },
    ];
  }

  if (currentUser && currentUser.role === 'developer') {
    const ownedQuery = Service.find({ owner: currentUser._id });
    const ownedServices =
      typeof ownedQuery.select === 'function'
        ? await ownedQuery.select('_id')
        : await ownedQuery;

    const ownedServiceIds = ownedServices.map((item) => item._id);
    const ownedIdSet = new Set(ownedServiceIds.map((id) => String(id)));

    if (service) {
      if (!ownedIdSet.has(String(service))) {
        return {
          data: [],
          pagination: {
            total: 0,
            page,
            limit,
            pages: 0,
          },
        };
      }
      filter.service = service;
    } else {
      if (ownedServiceIds.length === 0) {
        return {
          data: [],
          pagination: {
            total: 0,
            page,
            limit,
            pages: 0,
          },
        };
      }
      filter.service = { $in: ownedServiceIds };
    }
  } else if (service) {
    filter.service = service;
  }

  const skip = (page - 1) * limit;
  const sortDirection = sortOrder === 'asc' ? 1 : -1;
  const sort = { [sortBy]: sortDirection };

  const [total, incidents] = await Promise.all([
    Incident.countDocuments(filter),
    Incident.find(filter).sort(sort).skip(skip).limit(limit),
  ]);

  const pages = total === 0 ? 0 : Math.ceil(total / limit);

  return {
    data: incidents.map(serializeIncident),
    pagination: {
      total,
      page,
      limit,
      pages,
    },
  };
}

/**
 * Retrieves an incident along with its timeline entries sorted ascending by `createdAt`.
 * Developers may retrieve only incidents for services they own (404 otherwise).
 */
async function getIncidentById({ id, currentUser }) {
  const incident = await requireIncident(id);

  if (currentUser && currentUser.role === 'developer') {
    const service = await Service.findById(incident.service);
    if (!service || String(service.owner) !== String(currentUser._id)) {
      throw new ApiError(404, 'Incident not found');
    }
  }

  let timelineQuery = IncidentTimeline.find({ incident: incident._id });
  if (typeof timelineQuery.sort === 'function') {
    timelineQuery = timelineQuery.sort({ createdAt: 1 });
  }
  if (timelineQuery && typeof timelineQuery.limit === 'function') {
    timelineQuery = timelineQuery.limit(MAX_TIMELINE_ENTRIES);
  }
  const timelineEntries = await timelineQuery;

  return {
    ...serializeIncident(incident),
    timeline: timelineEntries.map(serializeTimelineEntry),
  };
}

/**
 * Updates editable incident fields (`title`, `description`, `severity`, `assignedTo`)
 * atomically via conditional `findOneAndUpdate` matching only supplied fields'
 * previously-read values, and emits timeline + audit entries inside a transaction.
 */
async function updateIncident({
  id,
  data,
  currentUser,
  ipAddress,
  session: existingSession = null,
}) {
  const incident = await requireIncident(id);
  const service = await requireService(incident.service);

  assertServiceOwnership(service, currentUser, 'update this incident');

  const previousSeverity = incident.severity;
  const previousAssignedTo = incident.assignedTo
    ? String(incident.assignedTo)
    : null;

  const filter = { _id: incident._id };
  const updateFields = {};

  if (data.assignedTo !== undefined) {
    if (data.assignedTo === null) {
      updateFields.assignedTo = null;
    } else {
      const assignee = await resolveEligibleAssignee(data.assignedTo);

      if (
        currentUser.role !== 'admin' &&
        String(assignee._id) !== String(currentUser._id) &&
        String(service.owner) !== String(assignee._id)
      ) {
        throw new ApiError(
          403,
          'Developers can only assign incidents to themselves or a developer who owns the service'
        );
      }

      updateFields.assignedTo = assignee._id;
    }

    if (previousAssignedTo) {
      filter.assignedTo = incident.assignedTo;
    } else {
      filter.$or = [{ assignedTo: null }, { assignedTo: { $exists: false } }];
    }
  }

  if (data.title !== undefined) {
    filter.title = incident.title;
    updateFields.title = data.title;
  }
  if (data.description !== undefined) {
    filter.description = incident.description;
    updateFields.description = data.description;
  }
  if (data.severity !== undefined) {
    filter.severity = previousSeverity;
    updateFields.severity = data.severity;
  }

  return runInTransaction(
    async (session) => {
      const updatedIncident = await Incident.findOneAndUpdate(
        filter,
        { $set: updateFields },
        { new: true, runValidators: true, session }
      );

      if (!updatedIncident) {
        throw new ApiError(
          409,
          'Incident was updated by another request. Please refresh and try again.'
        );
      }

      const nextAssignedTo = updatedIncident.assignedTo
        ? String(updatedIncident.assignedTo)
        : null;

      if (
        data.severity !== undefined &&
        updatedIncident.severity !== previousSeverity
      ) {
        await IncidentTimeline.create(
          [
            {
              incident: updatedIncident._id,
              eventType: 'severity_change',
              message: `Severity changed from '${previousSeverity}' to '${updatedIncident.severity}'`,
              author: currentUser._id,
              metadata: {
                previousSeverity,
                newSeverity: updatedIncident.severity,
              },
            },
          ],
          { session }
        );
      }

      if (
        data.assignedTo !== undefined &&
        nextAssignedTo !== previousAssignedTo
      ) {
        await IncidentTimeline.create(
          [
            {
              incident: updatedIncident._id,
              eventType: 'assignment',
              message: nextAssignedTo
                ? `Incident assigned to developer ${nextAssignedTo}`
                : 'Incident unassigned',
              author: currentUser._id,
              metadata: {
                previousAssignedTo,
                newAssignedTo: nextAssignedTo,
              },
            },
          ],
          { session }
        );
      }

      await recordAuditLog({
        actor: currentUser._id,
        actorType: 'user',
        action: 'INCIDENT_UPDATED',
        targetModel: 'Incident',
        targetId: updatedIncident._id,
        status: 'success',
        ipAddress,
        metadata: {
          updatedFields: Object.keys(data),
          ...(data.severity !== undefined
            ? { previousSeverity, newSeverity: updatedIncident.severity }
            : {}),
          ...(data.assignedTo !== undefined
            ? { previousAssignedTo, newAssignedTo: nextAssignedTo }
            : {}),
        },
        session,
      });

      return serializeIncident(updatedIncident);
    },
    { session: existingSession }
  );
}

/**
 * Transitions incident status according to allowed lifecycle rules, managing
 * `resolvedAt`, `resolutionSummary`, automatic timeline entries, and audit logging.
 */
async function updateIncidentStatus({ id, data, currentUser, ipAddress }) {
  const incident = await requireIncident(id);
  const service = await requireService(incident.service);

  assertServiceOwnership(service, currentUser, 'change incident status');

  const currentStatus = incident.status;
  const nextStatus = data.status;

  if (nextStatus === currentStatus) {
    throw new ApiError(400, `Incident is already in '${currentStatus}' status`);
  }

  const allowedNext = ALLOWED_INCIDENT_TRANSITIONS[currentStatus] || [];
  if (!allowedNext.includes(nextStatus)) {
    throw new ApiError(
      400,
      `Invalid status transition from '${currentStatus}' to '${nextStatus}'`
    );
  }

  const updateFields = {
    status: nextStatus,
  };

  if (nextStatus === 'resolved') {
    if (!data.resolutionSummary || !data.resolutionSummary.trim()) {
      throw new ApiError(
        400,
        'resolutionSummary is required when resolving an incident'
      );
    }

    const resolvedAt = new Date();
    if (incident.startedAt && resolvedAt < incident.startedAt) {
      throw new ApiError(400, 'Validation failed', [
        {
          field: 'resolvedAt',
          message: 'resolvedAt cannot be earlier than startedAt',
        },
      ]);
    }

    updateFields.resolvedAt = resolvedAt;
    updateFields.resolutionSummary = data.resolutionSummary.trim();
  } else if (currentStatus === 'resolved' && nextStatus === 'open') {
    updateFields.resolvedAt = null;
    updateFields.resolutionSummary = '';
  } else if (nextStatus === 'closed' && !incident.resolvedAt) {
    const resolvedAt = new Date();
    if (incident.startedAt && resolvedAt < incident.startedAt) {
      throw new ApiError(400, 'Validation failed', [
        {
          field: 'resolvedAt',
          message: 'resolvedAt cannot be earlier than startedAt',
        },
      ]);
    }

    updateFields.resolvedAt = resolvedAt;
  }

  return runInTransaction(async (session) => {
    const updatedIncident = await Incident.findOneAndUpdate(
      { _id: incident._id, status: currentStatus },
      { $set: updateFields },
      { new: true, runValidators: true, session }
    );

    if (!updatedIncident) {
      throw new ApiError(
        409,
        'Incident status was updated by another request. Please refresh and try again.'
      );
    }

    const statusMessage =
      data.message || `Status changed from '${currentStatus}' to '${nextStatus}'`;

    await IncidentTimeline.create(
      [
        {
          incident: updatedIncident._id,
          eventType: 'status_change',
          message: statusMessage,
          author: currentUser._id,
          previousStatus: currentStatus,
          newStatus: nextStatus,
        },
      ],
      { session }
    );

    if (nextStatus === 'resolved') {
      await IncidentTimeline.create(
        [
          {
            incident: updatedIncident._id,
            eventType: 'resolved',
            message: `Incident resolved: ${updatedIncident.resolutionSummary}`,
            author: currentUser._id,
            previousStatus: currentStatus,
            newStatus: 'resolved',
          },
        ],
        { session }
      );
    }

    await recordAuditLog({
      actor: currentUser._id,
      actorType: 'user',
      action: 'INCIDENT_STATUS_CHANGED',
      targetModel: 'Incident',
      targetId: updatedIncident._id,
      status: 'success',
      ipAddress,
      metadata: {
        previousStatus: currentStatus,
        newStatus: nextStatus,
        ...(nextStatus === 'resolved'
          ? { resolutionSummary: updatedIncident.resolutionSummary }
          : {}),
      },
      session,
    });

    return serializeIncident(updatedIncident);
  });
}

/**
 * Adds a comment entry to an incident's timeline and writes an audit log.
 */
async function addIncidentComment({ id, message, currentUser, ipAddress }) {
  const incident = await requireIncident(id);
  const service = await requireService(incident.service);

  assertServiceOwnership(service, currentUser, 'comment on this incident');

  return runInTransaction(async (session) => {
    const entry = extractCreatedDoc(
      await IncidentTimeline.create(
        [
          {
            incident: incident._id,
            eventType: 'comment',
            message,
            author: currentUser._id,
          },
        ],
        { session }
      )
    );

    await recordAuditLog({
      actor: currentUser._id,
      actorType: 'user',
      action: 'INCIDENT_COMMENT_ADDED',
      targetModel: 'Incident',
      targetId: incident._id,
      status: 'success',
      ipAddress,
      metadata: {
        timelineEntryId: String(entry._id),
      },
      session,
    });

    return serializeTimelineEntry(entry);
  });
}

/**
 * Links (or replaces) a Deployment on an Incident atomically via conditional
 * `findOneAndUpdate` after confirming both belong to the same Service, then
 * writes timeline and audit entries inside a transaction.
 */
async function linkDeploymentToIncident({
  id,
  deploymentId,
  currentUser,
  ipAddress,
  session: existingSession = null,
}) {
  const incident = await requireIncident(id);
  const service = await requireService(incident.service);

  assertServiceOwnership(
    service,
    currentUser,
    'link a deployment to this incident'
  );

  const deployment = await resolveServiceDeployment(
    deploymentId,
    incident.service
  );

  const previousDeploymentId = incident.deployment
    ? String(incident.deployment)
    : null;

  const filter = previousDeploymentId
    ? { _id: incident._id, deployment: incident.deployment }
    : {
        _id: incident._id,
        $or: [{ deployment: null }, { deployment: { $exists: false } }],
      };

  return runInTransaction(
    async (session) => {
      const updatedIncident = await Incident.findOneAndUpdate(
        filter,
        { $set: { deployment: deployment._id } },
        { new: true, runValidators: true, session }
      );

      if (!updatedIncident) {
        throw new ApiError(
          409,
          'Incident linked deployment was updated by another request. Please refresh and try again.'
        );
      }

      await IncidentTimeline.create(
        [
          {
            incident: updatedIncident._id,
            eventType: 'deployment_linked',
            message: previousDeploymentId
              ? `Replaced linked deployment (${previousDeploymentId}) with deployment ${deployment._id}`
              : `Linked deployment ${deployment._id}`,
            author: currentUser._id,
            metadata: {
              previousDeploymentId,
              deploymentId: String(deployment._id),
              version: deployment.version,
            },
          },
        ],
        { session }
      );

      await recordAuditLog({
        actor: currentUser._id,
        actorType: 'user',
        action: 'INCIDENT_DEPLOYMENT_LINKED',
        targetModel: 'Incident',
        targetId: updatedIncident._id,
        status: 'success',
        ipAddress,
        metadata: {
          previousDeploymentId,
          deploymentId: String(deployment._id),
        },
        session,
      });

      return serializeIncident(updatedIncident);
    },
    { session: existingSession }
  );
}

module.exports = {
  MAX_TIMELINE_ENTRIES,
  createIncident,
  listIncidents,
  getIncidentById,
  updateIncident,
  updateIncidentStatus,
  addIncidentComment,
  linkDeploymentToIncident,
};
