const Service = require('../models/Service');
const Deployment = require('../models/Deployment');
const User = require('../models/User');
const ApiError = require('../utils/ApiError');
const { serializeService } = require('../utils/serviceSerializer');
const { recordAuditLog } = require('./auditService');
const { runInTransaction } = require('../utils/transaction');

function extractCreatedDoc(result) {
  return Array.isArray(result) ? result[0] : result;
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Verifies that an admin-specified owner user exists, is active,
 * and holds an eligible role (`admin` or `developer`).
 */
async function resolveVerifiedOwner(ownerId) {
  const ownerUser = await User.findById(ownerId);
  if (!ownerUser) {
    throw new ApiError(404, 'Referenced owner user not found');
  }
  if (!ownerUser.isActive) {
    throw new ApiError(400, 'Referenced owner user is inactive');
  }
  if (ownerUser.role !== 'admin' && ownerUser.role !== 'developer') {
    throw new ApiError(
      400,
      'Service owner must be an active admin or developer'
    );
  }
  return ownerUser._id;
}

/**
 * Checks whether the current user is an admin or the owner of the service.
 */
function assertServiceAccess(service, currentUser, actionLabel) {
  if (currentUser.role === 'admin') {
    return;
  }

  if (String(service.owner) !== String(currentUser._id)) {
    throw new ApiError(
      403,
      `You do not have permission to ${actionLabel} this service`
    );
  }
}

/**
 * Creates a new service and records an append-only AuditLog entry atomically.
 */
async function createService({
  data,
  currentUser,
  ipAddress,
  session: existingSession = null,
}) {
  // Developers always own the services they create; client-supplied owner is ignored.
  let ownerId = currentUser._id;
  if (currentUser.role === 'admin' && data.owner) {
    ownerId = await resolveVerifiedOwner(data.owner);
  }

  const duplicate = await Service.findOne({
    name: data.name,
    environment: data.environment,
  });
  if (duplicate) {
    throw new ApiError(
      409,
      'A service with this name already exists in this environment'
    );
  }

  return runInTransaction(
    async (session) => {
      const service = extractCreatedDoc(
        await Service.create(
          [
            {
              name: data.name,
              description: data.description ?? '',
              environment: data.environment,
              ...(data.repositoryUrl !== undefined
                ? { repositoryUrl: data.repositoryUrl }
                : {}),
              ...(data.healthCheckUrl !== undefined
                ? { healthCheckUrl: data.healthCheckUrl }
                : {}),
              isActive: data.isActive !== undefined ? data.isActive : true,
              owner: ownerId,
            },
          ],
          { session }
        )
      );

      await recordAuditLog({
        actor: currentUser._id,
        actorType: 'user',
        action: 'SERVICE_CREATED',
        targetModel: 'Service',
        targetId: service._id,
        status: 'success',
        ipAddress,
        metadata: {
          name: service.name,
          environment: service.environment,
          owner: String(service.owner),
        },
        session,
      });

      return serializeService(service);
    },
    { session: existingSession }
  );
}

/**
 * Lists services with pagination, search, filters, and sorting.
 */
async function listServices({ query }) {
  const {
    page = 1,
    limit = 10,
    search,
    environment,
    isActive,
    sortBy = 'createdAt',
    sortOrder = 'desc',
  } = query;

  const filter = {};
  if (environment) {
    filter.environment = environment;
  }
  if (typeof isActive === 'boolean') {
    filter.isActive = isActive;
  }
  if (search) {
    const safePattern = escapeRegex(search);
    filter.$or = [
      { name: { $regex: safePattern, $options: 'i' } },
      { description: { $regex: safePattern, $options: 'i' } },
    ];
  }

  const skip = (page - 1) * limit;
  const sortDirection = sortOrder === 'asc' ? 1 : -1;
  const sort = { [sortBy]: sortDirection };

  const [total, services] = await Promise.all([
    Service.countDocuments(filter),
    Service.find(filter).sort(sort).skip(skip).limit(limit),
  ]);

  const pages = total === 0 ? 0 : Math.ceil(total / limit);

  return {
    data: services.map(serializeService),
    pagination: {
      total,
      page,
      limit,
      pages,
    },
  };
}

/**
 * Retrieves a single service by ID.
 */
async function getServiceById(id) {
  const service = await Service.findById(id);
  if (!service) {
    throw new ApiError(404, 'Service not found');
  }
  return serializeService(service);
}

/**
 * Partially updates an existing service and records an AuditLog entry atomically.
 */
async function updateService({
  id,
  data,
  currentUser,
  ipAddress,
  session: existingSession = null,
}) {
  const service = await Service.findById(id);
  if (!service) {
    throw new ApiError(404, 'Service not found');
  }

  assertServiceAccess(service, currentUser, 'update');

  if (data.owner !== undefined) {
    if (currentUser.role !== 'admin') {
      throw new ApiError(403, 'Only admins can change service ownership');
    }
    service.owner = await resolveVerifiedOwner(data.owner);
  }

  const nextName = data.name !== undefined ? data.name : service.name;
  const nextEnvironment =
    data.environment !== undefined ? data.environment : service.environment;

  if (nextEnvironment !== service.environment) {
    const hasDeployments = await Deployment.exists({ service: service._id });
    if (hasDeployments) {
      throw new ApiError(
        409,
        'Cannot change service environment while deployments exist for this service'
      );
    }
  }

  if (nextName !== service.name || nextEnvironment !== service.environment) {
    const conflict = await Service.findOne({
      name: nextName,
      environment: nextEnvironment,
      _id: { $ne: service._id },
    });
    if (conflict) {
      throw new ApiError(
        409,
        'A service with this name already exists in this environment'
      );
    }
  }

  const updatableFields = [
    'name',
    'description',
    'environment',
    'repositoryUrl',
    'healthCheckUrl',
  ];
  for (const field of updatableFields) {
    if (data[field] !== undefined) {
      service[field] = data[field];
    }
  }

  return runInTransaction(
    async (session) => {
      await service.save({ session });

      await recordAuditLog({
        actor: currentUser._id,
        actorType: 'user',
        action: 'SERVICE_UPDATED',
        targetModel: 'Service',
        targetId: service._id,
        status: 'success',
        ipAddress,
        metadata: {
          updatedFields: Object.keys(data),
          name: service.name,
          environment: service.environment,
        },
        session,
      });

      return serializeService(service);
    },
    { session: existingSession }
  );
}

/**
 * Soft-deactivates an active service (`isActive = false`) and logs the action
 * atomically. Never deletes the record and never reactivates an inactive service.
 */
async function deactivateService({
  id,
  currentUser,
  ipAddress,
  session: existingSession = null,
}) {
  const service = await Service.findById(id);
  if (!service) {
    throw new ApiError(404, 'Service not found');
  }

  assertServiceAccess(service, currentUser, 'deactivate');

  if (!service.isActive) {
    throw new ApiError(409, 'Service is already inactive');
  }

  return runInTransaction(
    async (session) => {
      service.isActive = false;
      await service.save({ session });

      await recordAuditLog({
        actor: currentUser._id,
        actorType: 'user',
        action: 'SERVICE_DEACTIVATED',
        targetModel: 'Service',
        targetId: service._id,
        status: 'success',
        ipAddress,
        metadata: {
          name: service.name,
          environment: service.environment,
        },
        session,
      });

      return serializeService(service);
    },
    { session: existingSession }
  );
}

module.exports = {
  createService,
  listServices,
  getServiceById,
  updateService,
  deactivateService,
};
