const { listAuditLogs: listAuditLogRecords } = require('../services/auditService');

/**
 * GET /api/audit-logs
 */
async function listAuditLogs(req, res) {
  const result = await listAuditLogRecords({
    query: req.validatedQuery || req.query,
  });

  return res.status(200).json({
    success: true,
    data: result.data,
    pagination: result.pagination,
  });
}

module.exports = {
  listAuditLogs,
};
