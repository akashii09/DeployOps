const {
  createIncident: createIncidentRecord,
  listIncidents: listIncidentRecords,
  getIncidentById: getIncidentRecordById,
  updateIncident: updateIncidentRecord,
  updateIncidentStatus: updateIncidentStatusRecord,
  addIncidentComment: addIncidentCommentRecord,
  linkDeploymentToIncident: linkDeploymentRecord,
} = require('../services/incidentService');
const { extractClientIp } = require('../services/auditService');

/**
 * POST /api/incidents
 */
async function createIncident(req, res) {
  const incident = await createIncidentRecord({
    data: req.body,
    currentUser: req.user,
    ipAddress: extractClientIp(req),
  });

  return res.status(201).json({
    success: true,
    message: 'Incident created successfully',
    data: incident,
  });
}

/**
 * GET /api/incidents
 */
async function listIncidents(req, res) {
  const result = await listIncidentRecords({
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
 * GET /api/incidents/:id
 */
async function getIncident(req, res) {
  const incident = await getIncidentRecordById({
    id: req.params.id,
    currentUser: req.user,
  });

  return res.status(200).json({
    success: true,
    data: incident,
  });
}

/**
 * PATCH /api/incidents/:id
 */
async function updateIncident(req, res) {
  const incident = await updateIncidentRecord({
    id: req.params.id,
    data: req.body,
    currentUser: req.user,
    ipAddress: extractClientIp(req),
  });

  return res.status(200).json({
    success: true,
    message: 'Incident updated successfully',
    data: incident,
  });
}

/**
 * PATCH /api/incidents/:id/status
 */
async function updateIncidentStatus(req, res) {
  const incident = await updateIncidentStatusRecord({
    id: req.params.id,
    data: req.body,
    currentUser: req.user,
    ipAddress: extractClientIp(req),
  });

  return res.status(200).json({
    success: true,
    message: 'Incident status updated successfully',
    data: incident,
  });
}

/**
 * POST /api/incidents/:id/comments
 */
async function addIncidentComment(req, res) {
  const entry = await addIncidentCommentRecord({
    id: req.params.id,
    message: req.body.message,
    currentUser: req.user,
    ipAddress: extractClientIp(req),
  });

  return res.status(201).json({
    success: true,
    message: 'Comment added successfully',
    data: entry,
  });
}

/**
 * POST /api/incidents/:id/link-deployment
 */
async function linkDeployment(req, res) {
  const incident = await linkDeploymentRecord({
    id: req.params.id,
    deploymentId: req.body.deploymentId,
    currentUser: req.user,
    ipAddress: extractClientIp(req),
  });

  return res.status(200).json({
    success: true,
    message: 'Deployment linked to incident successfully',
    data: incident,
  });
}

module.exports = {
  createIncident,
  listIncidents,
  getIncident,
  updateIncident,
  updateIncidentStatus,
  addIncidentComment,
  linkDeployment,
};
