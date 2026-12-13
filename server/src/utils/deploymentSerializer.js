/**
 * Serializes a Deployment Mongoose document or lean object for API responses,
 * omitting internal Mongoose metadata (`__v`) and avoiding exposure of
 * unauthorized Service fields.
 */
function serializeDeployment(deployment) {
  if (!deployment) {
    return null;
  }

  const plain =
    typeof deployment.toObject === 'function'
      ? deployment.toObject()
      : deployment;

  const serviceId =
    plain.service && typeof plain.service === 'object' && plain.service._id
      ? String(plain.service._id)
      : plain.service
        ? String(plain.service)
        : null;

  const initiatedByValue =
    plain.initiatedBy &&
    typeof plain.initiatedBy === 'object' &&
    plain.initiatedBy._id
      ? String(plain.initiatedBy._id)
      : plain.initiatedBy
        ? String(plain.initiatedBy)
        : null;

  return {
    id: plain._id ? String(plain._id) : undefined,
    service: serviceId,
    environment: plain.environment,
    version: plain.version,
    commitSha: plain.commitSha,
    branch: plain.branch ?? 'main',
    status: plain.status,
    initiatedBy: initiatedByValue,
    releaseNotes: plain.releaseNotes ?? '',
    startedAt: plain.startedAt ?? null,
    finishedAt: plain.finishedAt ?? null,
    createdAt: plain.createdAt,
    updatedAt: plain.updatedAt,
  };
}

module.exports = {
  serializeDeployment,
};
