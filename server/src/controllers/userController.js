const {
  listActiveDevelopers: fetchActiveDevelopers,
} = require('../services/userService');

/**
 * GET /api/users/developers
 */
async function listDevelopers(_req, res) {
  const developers = await fetchActiveDevelopers();

  return res.status(200).json({
    success: true,
    data: developers,
  });
}

module.exports = {
  listDevelopers,
};
