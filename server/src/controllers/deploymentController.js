const {
  createDeployment: createDeploymentRecord,
  listDeployments: listDeploymentRecords,
  getDeploymentById: getDeploymentRecordById,
  updateDeploymentStatus: updateDeploymentStatusRecord,
} = require('../services/deploymentService');
const { extractClientIp } = require('../services/auditService');

/**
 * POST /api/deployments
 */
async function createDeployment(req, res) {
  const deployment = await createDeploymentRecord({
    data: req.body,
    currentUser: req.user,
    ipAddress: extractClientIp(req),
  });

  return res.status(201).json({
    success: true,
    message: 'Deployment created successfully',
    data: deployment,
  });
}

/**
 * GET /api/deployments
 */
async function listDeployments(req, res) {
  const result = await listDeploymentRecords({
    query: req.validatedQuery || req.query,
    currentUser: req.user,
  });

  return res.status(200).json({
    success: true,
    data: result.data,
    pagination: result.pagination,
  });
}

/**
 * GET /api/deployments/:id
 */
async function getDeployment(req, res) {
  const deployment = await getDeploymentRecordById({
    id: req.params.id,
    currentUser: req.user,
  });

  return res.status(200).json({
    success: true,
    data: deployment,
  });
}

/**
 * PATCH /api/deployments/:id/status
 */
async function updateDeploymentStatus(req, res) {
  const deployment = await updateDeploymentStatusRecord({
    id: req.params.id,
    status: req.body.status,
    currentUser: req.user,
    ipAddress: extractClientIp(req),
  });

  return res.status(200).json({
    success: true,
    message: 'Deployment status updated successfully',
    data: deployment,
  });
}

module.exports = {
  createDeployment,
  listDeployments,
  getDeployment,
  updateDeploymentStatus,
};
