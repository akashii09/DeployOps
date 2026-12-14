const Deployment = require('../models/Deployment');
const Service = require('../models/Service');
const ApiError = require('../utils/ApiError');
const { serializeDeployment } = require('../utils/deploymentSerializer');
const { recordAuditLog } = require('./auditService');
const { runInTransaction } = require('../utils/transaction');

function extractCreatedDoc(result) {
  return Array.isArray(result) ? result[0] : result;
}

const ALLOWED_STATUS_TRANSITIONS = Object.freeze({
  pending: ['in_progress', 'failed'],
  in_progress: ['successful', 'failed'],
  successful: [],
  failed: [],
});

/**
 * Fetches a Service by ID or throws 404.
 */
async function requireService(serviceId) {
  const service = await Service.findById(serviceId);
  if (!service) {
    throw new ApiError(404, 'Service not found');
  }
  return service;
}

/**
 * Verifies that a Developer owns the target Service.
 * Admins are allowed for any Service.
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
 * Creates a new Deployment for an active Service atomically with its audit log.
 * `environment` is derived from `Service.environment`, `initiatedBy` from
 * `req.user._id`, and initial `status` is always forced to `'pending'`.
 */
async function createDeployment({
  data,
  currentUser,
  ipAddress,
  session: existingSession = null,
}) {
  const service = await requireService(data.service);

  if (!service.isActive) {
    throw new ApiError(400, 'Cannot create deployment for an inactive service');
  }

  assertServiceOwnership(service, currentUser, 'create a deployment');

  return runInTransaction(
    async (session) => {
      const deployment = extractCreatedDoc(
        await Deployment.create(
          [
            {
              service: service._id,
              environment: service.environment,
              version: data.version,
              commitSha: data.commitSha,
              ...(data.branch !== undefined ? { branch: data.branch } : {}),
              ...(data.releaseNotes !== undefined
                ? { releaseNotes: data.releaseNotes }
                : {}),
              status: 'pending',
              initiatedBy: currentUser._id,
              startedAt: null,
              finishedAt: null,
            },
          ],
          { session }
        )
      );

      await recordAuditLog({
        actor: currentUser._id,
        actorType: 'user',
        action: 'DEPLOYMENT_CREATED',
        targetModel: 'Deployment',
        targetId: deployment._id,
        status: 'success',
        ipAddress,
        metadata: {
          service: String(deployment.service),
          environment: deployment.environment,
          version: deployment.version,
          commitSha: deployment.commitSha,
          status: deployment.status,
        },
        session,
      });

      return serializeDeployment(deployment);
    },
    { session: existingSession }
  );
}

/**
 * Lists deployments with pagination, filtering, and allowlisted sorting.
 * Developers are restricted to deployments belonging to services they own.
 */
async function listDeployments({ query, currentUser }) {
  const {
    page = 1,
    limit = 10,
    service,
    environment,
    status,
    initiatedBy,
    sortBy = 'createdAt',
    sortOrder = 'desc',
  } = query;

  const filter = {};
  if (environment) {
    filter.environment = environment;
  }
  if (status) {
    filter.status = status;
  }
  if (initiatedBy) {
    filter.initiatedBy = initiatedBy;
  }

  if (currentUser.role === 'developer') {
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

  const [total, deployments] = await Promise.all([
    Deployment.countDocuments(filter),
    Deployment.find(filter).sort(sort).skip(skip).limit(limit),
  ]);

  const pages = total === 0 ? 0 : Math.ceil(total / limit);

  return {
    data: deployments.map(serializeDeployment),
    pagination: {
      total,
      page,
      limit,
      pages,
    },
  };
}

/**
 * Retrieves a single deployment by ID while enforcing Developer ownership rules.
 */
async function getDeploymentById({ id, currentUser }) {
  const deployment = await Deployment.findById(id);
  if (!deployment) {
    throw new ApiError(404, 'Deployment not found');
  }

  if (currentUser.role === 'developer') {
    const service = await Service.findById(deployment.service);
    if (!service || String(service.owner) !== String(currentUser._id)) {
      throw new ApiError(404, 'Deployment not found');
    }
  }

  return serializeDeployment(deployment);
}

/**
 * Updates deployment status atomically and transactionally according to allowed
 * lifecycle transitions, setting server-controlled `startedAt` and `finishedAt`
 * timestamps and rejecting stale concurrent updates with HTTP 409.
 */
async function updateDeploymentStatus({
  id,
  status: nextStatus,
  currentUser,
  ipAddress,
  session: existingSession = null,
}) {
  const deployment = await Deployment.findById(id);
  if (!deployment) {
    throw new ApiError(404, 'Deployment not found');
  }

  let targetService = null;
  if (currentUser.role === 'developer') {
    targetService = await requireService(deployment.service);
    assertServiceOwnership(
      targetService,
      currentUser,
      'update deployment status'
    );
  }

  const currentStatus = deployment.status;
  if (nextStatus === currentStatus) {
    throw new ApiError(
      400,
      `Deployment is already in '${currentStatus}' status`
    );
  }

  const allowedNext = ALLOWED_STATUS_TRANSITIONS[currentStatus] || [];
  if (!allowedNext.includes(nextStatus)) {
    throw new ApiError(
      400,
      `Invalid status transition from '${currentStatus}' to '${nextStatus}'`
    );
  }

  const updateFields = {
    status: nextStatus,
  };

  if (currentStatus === 'pending' && nextStatus === 'in_progress') {
    if (!targetService) {
      targetService = await requireService(deployment.service);
    }
    if (!targetService.isActive) {
      throw new ApiError(
        400,
        'Cannot start a deployment for an inactive service'
      );
    }
    updateFields.startedAt = new Date();
  }

  if (nextStatus === 'successful' || nextStatus === 'failed') {
    const finishedAt = new Date();
    if (deployment.startedAt && finishedAt < deployment.startedAt) {
      throw new ApiError(400, 'Validation failed', [
        {
          field: 'finishedAt',
          message: 'finishedAt cannot be earlier than startedAt',
        },
      ]);
    }
    updateFields.finishedAt = finishedAt;
  }

  return runInTransaction(
    async (session) => {
      const updatedDeployment = await Deployment.findOneAndUpdate(
        { _id: deployment._id, status: currentStatus },
        { $set: updateFields },
        { new: true, runValidators: true, session }
      );

      if (!updatedDeployment) {
        throw new ApiError(
          409,
          'Deployment status was updated by another request. Please refresh and try again.'
        );
      }

      await recordAuditLog({
        actor: currentUser._id,
        actorType: 'user',
        action: 'DEPLOYMENT_STATUS_CHANGED',
        targetModel: 'Deployment',
        targetId: updatedDeployment._id,
        status: 'success',
        ipAddress,
        metadata: {
          service: String(updatedDeployment.service),
          environment: updatedDeployment.environment,
          previousStatus: currentStatus,
          newStatus: updatedDeployment.status,
        },
        session,
      });

      return serializeDeployment(updatedDeployment);
    },
    { session: existingSession }
  );
}

module.exports = {
  createDeployment,
  listDeployments,
  getDeploymentById,
  updateDeploymentStatus,
};
