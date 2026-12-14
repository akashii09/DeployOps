const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const env = require('../config/env');
const User = require('../models/User');
const ApiError = require('../utils/ApiError');
const { serializeUser } = require('../utils/userSerializer');
const { recordAuditLog } = require('./auditService');
const { runInTransaction } = require('../utils/transaction');

const SALT_ROUNDS = 10;

function extractCreatedDoc(result) {
  return Array.isArray(result) ? result[0] : result;
}

/**
 * Registers a new public user account and writes a `USER_REGISTERED` audit log
 * atomically inside a transaction. Role is always forced to 'viewer' regardless
 * of client input, and password hashing executes outside the transaction.
 */
async function registerUser({
  name,
  email,
  password,
  ipAddress = null,
  session: existingSession = null,
}) {
  const normalizedEmail = email.trim().toLowerCase();

  const existingUser = await User.findOne({ email: normalizedEmail });
  if (existingUser) {
    throw new ApiError(409, 'An account with this email already exists');
  }

  const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);

  return runInTransaction(
    async (session) => {
      const user = extractCreatedDoc(
        await User.create(
          [
            {
              name: name.trim(),
              email: normalizedEmail,
              passwordHash,
              role: 'viewer',
            },
          ],
          { session }
        )
      );

      await recordAuditLog({
        actor: user._id,
        actorType: 'user',
        action: 'USER_REGISTERED',
        targetModel: 'User',
        targetId: user._id,
        status: 'success',
        ipAddress,
        metadata: {
          role: user.role,
        },
        session,
      });

      return serializeUser(user);
    },
    { session: existingSession }
  );
}

/**
 * Authenticates an existing user, issues an HS256-signed JWT, and logs
 * authentication outcomes (`LOGIN_SUCCESS`, `LOGIN_FAILED`, `LOGIN_BLOCKED_INACTIVE`).
 * Password verification and JWT signing run outside the transaction; successful
 * login persistence (`lastLoginAt` and `LOGIN_SUCCESS` audit) executes atomically.
 */
async function loginUser({
  email,
  password,
  ipAddress = null,
  session: existingSession = null,
}) {
  const normalizedEmail = email.trim().toLowerCase();

  // Explicitly select `passwordHash` because the User schema sets `select: false`.
  const user = await User.findOne({ email: normalizedEmail }).select(
    '+passwordHash'
  );

  if (!user) {
    await recordAuditLog({
      actor: null,
      actorType: 'system',
      action: 'LOGIN_FAILED',
      targetModel: 'User',
      targetId: null,
      status: 'failure',
      ipAddress,
      metadata: {
        reason: 'invalid_credentials',
      },
    });
    throw new ApiError(401, 'Invalid email or password');
  }

  const isPasswordValid = await bcrypt.compare(password, user.passwordHash);
  if (!isPasswordValid) {
    await recordAuditLog({
      actor: user._id,
      actorType: 'user',
      action: 'LOGIN_FAILED',
      targetModel: 'User',
      targetId: user._id,
      status: 'failure',
      ipAddress,
      metadata: {
        reason: 'invalid_credentials',
      },
    });
    throw new ApiError(401, 'Invalid email or password');
  }

  if (!user.isActive) {
    await recordAuditLog({
      actor: user._id,
      actorType: 'user',
      action: 'LOGIN_BLOCKED_INACTIVE',
      targetModel: 'User',
      targetId: user._id,
      status: 'failure',
      ipAddress,
      metadata: {
        reason: 'account_inactive',
      },
    });
    throw new ApiError(403, 'Account is inactive');
  }

  const { jwtSecret, jwtExpiresIn } = env.buildEnv();
  if (!jwtSecret) {
    throw new ApiError(500, 'Authentication configuration is missing');
  }

  const token = jwt.sign(
    {
      sub: String(user._id),
      role: user.role,
    },
    jwtSecret,
    {
      algorithm: 'HS256',
      expiresIn: jwtExpiresIn,
    }
  );

  const serializedUser = await runInTransaction(
    async (session) => {
      user.lastLoginAt = new Date();
      await user.save({ session });

      await recordAuditLog({
        actor: user._id,
        actorType: 'user',
        action: 'LOGIN_SUCCESS',
        targetModel: 'User',
        targetId: user._id,
        status: 'success',
        ipAddress,
        metadata: {
          role: user.role,
        },
        session,
      });

      return serializeUser(user);
    },
    { session: existingSession }
  );

  return {
    token,
    user: serializedUser,
  };
}

module.exports = {
  registerUser,
  loginUser,
};
