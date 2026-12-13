require('../src/config/env');

const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const { connectDB, disconnectDB } = require('../src/config/db');
const User = require('../src/models/User');
const { recordAuditLog } = require('../src/services/auditService');
const { serializeUser } = require('../src/utils/userSerializer');

const SALT_ROUNDS = 10;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Validates runtime administrator bootstrap environment variables before opening
 * a database connection. Throws explicit errors without ever exposing secrets.
 */
function validateSeedInputs(envSource = process.env) {
  const rawName = envSource.ADMIN_NAME;
  const name = typeof rawName === 'string' ? rawName.trim() : '';
  if (!name) {
    throw new Error('ADMIN_NAME environment variable is required.');
  }
  if (name.length < 2) {
    throw new Error('ADMIN_NAME must be at least 2 characters.');
  }
  if (name.length > 80) {
    throw new Error('ADMIN_NAME cannot exceed 80 characters.');
  }

  const rawEmail = envSource.ADMIN_EMAIL;
  const email = typeof rawEmail === 'string' ? rawEmail.trim().toLowerCase() : '';
  if (!email) {
    throw new Error('ADMIN_EMAIL environment variable is required.');
  }
  if (!EMAIL_REGEX.test(email)) {
    throw new Error('ADMIN_EMAIL must be a valid email address.');
  }

  const rawPassword = envSource.ADMIN_PASSWORD;
  if (typeof rawPassword !== 'string' || rawPassword.length === 0) {
    throw new Error('ADMIN_PASSWORD environment variable is required.');
  }
  if (rawPassword.length < 8) {
    throw new Error('ADMIN_PASSWORD must be at least 8 characters.');
  }
  if (rawPassword.length > 128) {
    throw new Error('ADMIN_PASSWORD cannot exceed 128 characters.');
  }

  return {
    name,
    email,
    password: rawPassword,
  };
}

async function findOneWithSession(UserModel, query, session) {
  const result = UserModel.findOne(query, null, { session });
  if (result && typeof result.session === 'function') {
    return result.session(session);
  }
  return result;
}

/**
 * One-time operator bootstrap helper to create the very first Admin account.
 * Must not be run concurrently. Executes user creation and `ADMIN_SEEDED`
 * audit logging atomically within a Mongoose transaction and refuses to
 * overwrite existing users, reset passwords, or create a second admin.
 */
async function seedAdmin({
  envSource = process.env,
  connect = connectDB,
  disconnect = disconnectDB,
  startSession = () => mongoose.startSession(),
  UserModel = User,
  hashPassword = (plain) => bcrypt.hash(plain, SALT_ROUNDS),
  writeAuditLog = recordAuditLog,
} = {}) {
  const { name, email, password } = validateSeedInputs(envSource);

  let primaryError = null;

  try {
    await connect();

    const session = await startSession();
    let transactionActive = false;
    let txError = null;

    try {
      session.startTransaction();
      transactionActive = true;

      const existingByEmail = await findOneWithSession(
        UserModel,
        { email },
        session
      );
      if (existingByEmail) {
        throw new Error(
          `Cannot bootstrap admin: an account with email '${email}' already exists.`
        );
      }

      const existingAdmin = await findOneWithSession(
        UserModel,
        { role: 'admin' },
        session
      );
      if (existingAdmin) {
        throw new Error(
          'Cannot bootstrap admin: an admin account already exists.'
        );
      }

      const passwordHash = await hashPassword(password);

      const createdResult = await UserModel.create(
        [
          {
            name,
            email,
            passwordHash,
            role: 'admin',
            isActive: true,
          },
        ],
        { session }
      );
      const createdAdmin = Array.isArray(createdResult)
        ? createdResult[0]
        : createdResult;

      await writeAuditLog({
        actor: null,
        actorType: 'system',
        action: 'ADMIN_SEEDED',
        targetModel: 'User',
        targetId: createdAdmin._id,
        status: 'success',
        metadata: {
          role: 'admin',
          source: 'cli_seed',
        },
        session,
      });

      await session.commitTransaction();
      transactionActive = false;

      return serializeUser(createdAdmin);
    } catch (error) {
      txError = error;
      if (transactionActive) {
        try {
          await session.abortTransaction();
        } catch {
          // Preserve the original failure rather than masking it.
        }
      }
      throw error;
    } finally {
      try {
        await session.endSession();
      } catch (endSessionError) {
        if (!txError) {
          throw endSessionError;
        }
      }
    }
  } catch (error) {
    primaryError = error;
    throw error;
  } finally {
    try {
      await disconnect();
    } catch (disconnectError) {
      if (!primaryError) {
        throw disconnectError;
      }
    }
  }
}

/*
 * One-time operator CLI execution guard. Do not run concurrently.
 */
if (require.main === module) {
  seedAdmin()
    .then((admin) => {
      console.log(
        `Admin account bootstrapped successfully: ${admin.email} (id: ${admin.id}, role: ${admin.role})`
      );
      process.exit(0);
    })
    .catch((error) => {
      console.error('Admin seed failed:', error.message);
      process.exit(1);
    });
}

module.exports = {
  SALT_ROUNDS,
  validateSeedInputs,
  seedAdmin,
};
