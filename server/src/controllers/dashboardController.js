const {
  getDashboardSummary: fetchDashboardSummary,
} = require('../services/dashboardService');

/**
 * GET /api/dashboard/summary
 */
async function getDashboardSummary(req, res) {
  const summary = await fetchDashboardSummary({
    query: req.validatedQuery || req.query,
    currentUser: req.user,
  });

  return res.status(200).json({
    success: true,
    data: summary,
  });
}

module.exports = {
  getDashboardSummary,
};
