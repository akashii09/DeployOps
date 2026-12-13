const {
  createService: createServiceRecord,
  listServices: listServiceRecords,
  getServiceById: getServiceRecordById,
  updateService: updateServiceRecord,
  deactivateService: deactivateServiceRecord,
} = require('../services/serviceService');
const { extractClientIp } = require('../services/auditService');

/**
 * POST /api/services
 */
async function createService(req, res) {
  const service = await createServiceRecord({
    data: req.body,
    currentUser: req.user,
    ipAddress: extractClientIp(req),
  });

  return res.status(201).json({
    success: true,
    message: 'Service created successfully',
    data: service,
  });
}

/**
 * GET /api/services
 */
async function listServices(req, res) {
  const result = await listServiceRecords({
    query: req.validatedQuery || req.query,
  });

  return res.status(200).json({
    success: true,
    data: result.data,
    pagination: result.pagination,
  });
}

/**
 * GET /api/services/:id
 */
async function getService(req, res) {
  const service = await getServiceRecordById(req.params.id);

  return res.status(200).json({
    success: true,
    data: service,
  });
}

/**
 * PATCH /api/services/:id
 */
async function updateService(req, res) {
  const service = await updateServiceRecord({
    id: req.params.id,
    data: req.body,
    currentUser: req.user,
    ipAddress: extractClientIp(req),
  });

  return res.status(200).json({
    success: true,
    message: 'Service updated successfully',
    data: service,
  });
}

/**
 * PATCH /api/services/:id/deactivate
 */
async function deactivateService(req, res) {
  const service = await deactivateServiceRecord({
    id: req.params.id,
    currentUser: req.user,
    ipAddress: extractClientIp(req),
  });

  return res.status(200).json({
    success: true,
    message: 'Service deactivated successfully',
    data: service,
  });
}

module.exports = {
  createService,
  listServices,
  getService,
  updateService,
  deactivateService,
};
