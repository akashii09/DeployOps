/**
 * Serializes a Service Mongoose document or lean object for API responses,
 * omitting internal Mongoose metadata like `__v`.
 */
function serializeService(service) {
  if (!service) {
    return null;
  }

  const plain =
    typeof service.toObject === 'function' ? service.toObject() : service;

  let ownerValue = plain.owner;
  if (plain.owner && typeof plain.owner === 'object' && plain.owner.email) {
    ownerValue = {
      id: plain.owner._id ? String(plain.owner._id) : undefined,
      name: plain.owner.name,
      email: plain.owner.email,
      role: plain.owner.role,
    };
  } else if (plain.owner) {
    ownerValue = String(plain.owner);
  }

  return {
    id: plain._id ? String(plain._id) : undefined,
    name: plain.name,
    description: plain.description ?? '',
    environment: plain.environment,
    repositoryUrl: plain.repositoryUrl ?? null,
    healthCheckUrl: plain.healthCheckUrl ?? null,
    isActive: Boolean(plain.isActive),
    owner: ownerValue,
    createdAt: plain.createdAt,
    updatedAt: plain.updatedAt,
  };
}

module.exports = {
  serializeService,
};
