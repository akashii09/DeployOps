const { registerUser, loginUser } = require('../services/authService');
const { extractClientIp } = require('../services/auditService');
const { serializeUser } = require('../utils/userSerializer');

/**
 * POST /api/auth/register
 */
async function register(req, res) {
  const user = await registerUser({
    name: req.body.name,
    email: req.body.email,
    password: req.body.password,
    ipAddress: extractClientIp(req),
  });

  return res.status(201).json({
    success: true,
    message: 'User registered successfully',
    user,
  });
}

/**
 * POST /api/auth/login
 */
async function login(req, res) {
  const result = await loginUser({
    email: req.body.email,
    password: req.body.password,
    ipAddress: extractClientIp(req),
  });

  return res.status(200).json({
    success: true,
    message: 'Login successful',
    token: result.token,
    user: result.user,
  });
}

/**
 * GET /api/auth/me
 */
function getMe(req, res) {
  return res.status(200).json({
    success: true,
    user: serializeUser(req.user),
  });
}

module.exports = {
  register,
  login,
  getMe,
};
