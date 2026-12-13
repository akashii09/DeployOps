const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');

const AuditLog = require('../models/AuditLog');
const { recordAuditLog } = require('../services/auditService');
const {
  SALT_ROUNDS,
  validateSeedInputs,
  seedAdmin,
} = require('../../scripts/seedAdmin');

function fakeObjectId() {
  return new mongoose.Types.ObjectId();
}

function createTransactionalHarness({
  initialUsers = [],
  shouldFailAudit = false,
  shouldFailCreate = false,
  shouldFailAbort = false,
  shouldFailEndSession = false,
} = {}) {
  const committedUsers = [...initialUsers];
  const committedAudits = [];
  let stagedUsers = [];
  let stagedAudits = [];
  const calls = [];
  const queries = [];
  const querySessions = [];
  const createOptions = [];
  const auditOptions = [];
  let transactionActive = false;

  const session = {
    startTransaction() {
      calls.push('startTransaction');
      transactionActive = true;
      stagedUsers = [];
      stagedAudits = [];
    },
    async commitTransaction() {
      calls.push('commitTransaction');
      committedUsers.push(...stagedUsers);
      committedAudits.push(...stagedAudits);
      stagedUsers = [];
      stagedAudits = [];
      transactionActive = false;
    },
    async abortTransaction() {
      calls.push('abortTransaction');
      stagedUsers = [];
      stagedAudits = [];
      transactionActive = false;
      if (shouldFailAbort) {
        throw new Error('Abort failed');
      }
    },
    async endSession() {
      calls.push('endSession');
      if (shouldFailEndSession) {
        throw new Error('End session failed');
      }
    },
  };

  const UserModel = {
    findOne(query, _projection, options) {
      queries.push(query);
      querySessions.push(options?.session);
      const resultPromise = (async () => {
        if (query.email) {
          return committedUsers.find((u) => u.email === query.email) || null;
        }
        if (query.role) {
          return committedUsers.find((u) => u.role === query.role) || null;
        }
        return null;
      })();

      resultPromise.session = (chainedSession) => {
        querySessions[querySessions.length - 1] = chainedSession;
        return resultPromise;
      };
      return resultPromise;
    },
    async create(docs, options) {
      calls.push('create');
      createOptions.push(options);
      if (shouldFailCreate) {
        throw new Error('Unexpected write failure');
      }
      const createdDocs = docs.map((doc) => ({
        _id: fakeObjectId(),
        ...doc,
        lastLoginAt: null,
        createdAt: new Date('2026-12-14T00:00:00.000Z'),
        updatedAt: new Date('2026-12-14T00:00:00.000Z'),
      }));
      if (transactionActive && options?.session === session) {
        stagedUsers.push(...createdDocs);
      } else {
        committedUsers.push(...createdDocs);
      }
      return createdDocs;
    },
  };

  async function writeAuditWithAuditModel(entry) {
    calls.push('audit');
    const originalCreate = AuditLog.create;
    AuditLog.create = async (docsOrDoc, options) => {
      auditOptions.push(options);
      if (shouldFailAudit) {
        throw new Error('Audit write failed');
      }
      const docs = Array.isArray(docsOrDoc) ? docsOrDoc : [docsOrDoc];
      const created = docs.map((doc) => ({
        _id: fakeObjectId(),
        ...doc,
        createdAt: new Date('2026-12-14T00:00:00.000Z'),
      }));
      if (transactionActive && options?.session === session) {
        stagedAudits.push(...created);
      } else {
        committedAudits.push(...created);
      }
      return Array.isArray(docsOrDoc) ? created : created[0];
    };

    try {
      return await recordAuditLog(entry);
    } finally {
      AuditLog.create = originalCreate;
    }
  }

  return {
    session,
    UserModel,
    writeAuditWithAuditModel,
    committedUsers,
    committedAudits,
    getStagedUsers: () => stagedUsers,
    getStagedAudits: () => stagedAudits,
    calls,
    queries,
    querySessions,
    createOptions,
    auditOptions,
  };
}

describe('First Admin Bootstrap CLI (seedAdmin.js)', () => {
  it('rejects missing ADMIN_NAME, ADMIN_EMAIL, or ADMIN_PASSWORD before connecting to MongoDB', async () => {
    const missingCases = [
      {
        env: {
          ADMIN_EMAIL: 'admin@deployops.local',
          ADMIN_PASSWORD: 'StrongPassword123',
        },
        pattern: /ADMIN_NAME environment variable is required/,
      },
      {
        env: {
          ADMIN_NAME: 'Platform Admin',
          ADMIN_PASSWORD: 'StrongPassword123',
        },
        pattern: /ADMIN_EMAIL environment variable is required/,
      },
      {
        env: {
          ADMIN_NAME: 'Platform Admin',
          ADMIN_EMAIL: 'admin@deployops.local',
        },
        pattern: /ADMIN_PASSWORD environment variable is required/,
      },
    ];

    for (const testCase of missingCases) {
      let connectCalled = false;
      let disconnectCalled = false;
      let startSessionCalled = false;

      await assert.rejects(
        () =>
          seedAdmin({
            envSource: testCase.env,
            connect: async () => {
              connectCalled = true;
            },
            disconnect: async () => {
              disconnectCalled = true;
            },
            startSession: async () => {
              startSessionCalled = true;
              return {};
            },
          }),
        testCase.pattern
      );

      assert.equal(connectCalled, false);
      assert.equal(disconnectCalled, false);
      assert.equal(startSessionCalled, false);
    }
  });

  it('rejects invalid name, email, and password boundaries before connecting and never leaks passwords in errors', async () => {
    const shortPassword = 'short7!';
    const overlongPassword = 'p'.repeat(129);

    const invalidCases = [
      {
        env: {
          ADMIN_NAME: 'A',
          ADMIN_EMAIL: 'admin@deployops.local',
          ADMIN_PASSWORD: 'ValidPassword123',
        },
        pattern: /ADMIN_NAME must be at least 2 characters/,
      },
      {
        env: {
          ADMIN_NAME: '   ',
          ADMIN_EMAIL: 'admin@deployops.local',
          ADMIN_PASSWORD: 'ValidPassword123',
        },
        pattern: /ADMIN_NAME environment variable is required/,
      },
      {
        env: {
          ADMIN_NAME: 'N'.repeat(81),
          ADMIN_EMAIL: 'admin@deployops.local',
          ADMIN_PASSWORD: 'ValidPassword123',
        },
        pattern: /ADMIN_NAME cannot exceed 80 characters/,
      },
      {
        env: {
          ADMIN_NAME: 'Platform Admin',
          ADMIN_EMAIL: 'not-an-email',
          ADMIN_PASSWORD: 'ValidPassword123',
        },
        pattern: /ADMIN_EMAIL must be a valid email address/,
      },
      {
        env: {
          ADMIN_NAME: 'Platform Admin',
          ADMIN_EMAIL: 'admin@deployops.local',
          ADMIN_PASSWORD: shortPassword,
        },
        pattern: /ADMIN_PASSWORD must be at least 8 characters/,
        forbiddenSecret: shortPassword,
      },
      {
        env: {
          ADMIN_NAME: 'Platform Admin',
          ADMIN_EMAIL: 'admin@deployops.local',
          ADMIN_PASSWORD: overlongPassword,
        },
        pattern: /ADMIN_PASSWORD cannot exceed 128 characters/,
        forbiddenSecret: overlongPassword,
      },
    ];

    for (const testCase of invalidCases) {
      let connectCalled = false;
      let disconnectCalled = false;

      await assert.rejects(
        () =>
          seedAdmin({
            envSource: testCase.env,
            connect: async () => {
              connectCalled = true;
            },
            disconnect: async () => {
              disconnectCalled = true;
            },
          }),
        (err) => {
          assert.match(err.message, testCase.pattern);
          if (testCase.forbiddenSecret) {
            assert.equal(
              err.message.includes(testCase.forbiddenSecret),
              false
            );
          }
          return true;
        }
      );

      assert.equal(connectCalled, false);
      assert.equal(disconnectCalled, false);
    }

    const boundaryValid = validateSeedInputs({
      ADMIN_NAME: '  Ab  ',
      ADMIN_EMAIL: '  ADMIN@DeployOps.Local  ',
      ADMIN_PASSWORD: 'x'.repeat(8),
    });
    assert.deepEqual(boundaryValid, {
      name: 'Ab',
      email: 'admin@deployops.local',
      password: 'x'.repeat(8),
    });
  });

  it('refuses when an account with ADMIN_EMAIL already exists without modifying it or committing changes', async () => {
    const existingUser = {
      _id: fakeObjectId(),
      email: 'existing@deployops.local',
      role: 'viewer',
      passwordHash: 'original-hash-untouched',
    };
    const harness = createTransactionalHarness({ initialUsers: [existingUser] });
    let connectCalled = false;
    let disconnectCalled = false;

    await assert.rejects(
      () =>
        seedAdmin({
          envSource: {
            ADMIN_NAME: 'Platform Admin',
            ADMIN_EMAIL: '  Existing@DeployOps.Local  ',
            ADMIN_PASSWORD: 'StrongPassword123',
          },
          connect: async () => {
            connectCalled = true;
          },
          disconnect: async () => {
            disconnectCalled = true;
          },
          startSession: async () => harness.session,
          UserModel: harness.UserModel,
          writeAuditLog: harness.writeAuditWithAuditModel,
        }),
      /already exists/
    );

    assert.equal(connectCalled, true);
    assert.equal(disconnectCalled, true);
    assert.deepEqual(harness.queries, [{ email: 'existing@deployops.local' }]);
    assert.deepEqual(harness.calls, [
      'startTransaction',
      'abortTransaction',
      'endSession',
    ]);
    assert.equal(harness.committedUsers.length, 1);
    assert.equal(harness.committedAudits.length, 0);
    assert.equal(existingUser.role, 'viewer');
    assert.equal(existingUser.passwordHash, 'original-hash-untouched');
  });

  it('refuses when an admin account with another email already exists without creating a duplicate admin', async () => {
    const existingAdmin = {
      _id: fakeObjectId(),
      email: 'first.admin@deployops.local',
      role: 'admin',
      passwordHash: 'existing-admin-hash',
    };
    const harness = createTransactionalHarness({ initialUsers: [existingAdmin] });
    let disconnectCalled = false;

    await assert.rejects(
      () =>
        seedAdmin({
          envSource: {
            ADMIN_NAME: 'Second Admin',
            ADMIN_EMAIL: 'second.admin@deployops.local',
            ADMIN_PASSWORD: 'StrongPassword123',
          },
          connect: async () => {},
          disconnect: async () => {
            disconnectCalled = true;
          },
          startSession: async () => harness.session,
          UserModel: harness.UserModel,
          writeAuditLog: harness.writeAuditWithAuditModel,
        }),
      /an admin account already exists/
    );

    assert.equal(disconnectCalled, true);
    assert.deepEqual(harness.queries, [
      { email: 'second.admin@deployops.local' },
      { role: 'admin' },
    ]);
    assert.deepEqual(harness.calls, [
      'startTransaction',
      'abortTransaction',
      'endSession',
    ]);
    assert.equal(harness.committedUsers.length, 1);
    assert.equal(harness.committedAudits.length, 0);
    assert.equal(existingAdmin.passwordHash, 'existing-admin-hash');
  });

  it('creates the first admin and ADMIN_SEEDED audit atomically inside a transaction, hashes with 10 rounds, and returns a safe DTO', async () => {
    const plainPassword = 'FirstAdminSecret!99';
    const harness = createTransactionalHarness();
    let disconnectCalled = false;

    assert.equal(SALT_ROUNDS, 10);

    const result = await seedAdmin({
      envSource: {
        ADMIN_NAME: '  Initial Admin  ',
        ADMIN_EMAIL: '  Admin@DeployOps.Local  ',
        ADMIN_PASSWORD: plainPassword,
      },
      connect: async () => {},
      disconnect: async () => {
        disconnectCalled = true;
      },
      startSession: async () => harness.session,
      UserModel: harness.UserModel,
      writeAuditLog: harness.writeAuditWithAuditModel,
    });

    assert.equal(disconnectCalled, true);
    assert.deepEqual(harness.calls, [
      'startTransaction',
      'create',
      'audit',
      'commitTransaction',
      'endSession',
    ]);
    assert.deepEqual(harness.querySessions, [harness.session, harness.session]);
    assert.deepEqual(harness.createOptions, [{ session: harness.session }]);
    assert.deepEqual(harness.auditOptions, [{ session: harness.session }]);

    assert.equal(harness.committedUsers.length, 1);
    assert.equal(harness.committedAudits.length, 1);
    const persistedUser = harness.committedUsers[0];
    const persistedAudit = harness.committedAudits[0];

    assert.equal(persistedUser.name, 'Initial Admin');
    assert.equal(persistedUser.email, 'admin@deployops.local');
    assert.equal(persistedUser.role, 'admin');
    assert.equal(persistedUser.isActive, true);
    assert.notEqual(persistedUser.passwordHash, plainPassword);
    assert.equal(bcrypt.getRounds(persistedUser.passwordHash), 10);
    assert.equal(
      await bcrypt.compare(plainPassword, persistedUser.passwordHash),
      true
    );

    assert.equal(persistedAudit.actor, null);
    assert.equal(persistedAudit.actorType, 'system');
    assert.equal(persistedAudit.action, 'ADMIN_SEEDED');
    assert.equal(persistedAudit.targetModel, 'User');
    assert.equal(String(persistedAudit.targetId), String(persistedUser._id));
    assert.equal(persistedAudit.status, 'success');
    assert.deepEqual(persistedAudit.metadata, {
      role: 'admin',
      source: 'cli_seed',
    });

    // Returned DTO must never expose password or passwordHash
    assert.deepEqual(result, {
      id: String(persistedUser._id),
      name: 'Initial Admin',
      email: 'admin@deployops.local',
      role: 'admin',
      isActive: true,
      lastLoginAt: null,
      createdAt: persistedUser.createdAt,
      updatedAt: persistedUser.updatedAt,
    });
    assert.equal(Object.prototype.hasOwnProperty.call(result, 'password'), false);
    assert.equal(
      Object.prototype.hasOwnProperty.call(result, 'passwordHash'),
      false
    );
    const serializedResult = JSON.stringify(result);
    assert.equal(serializedResult.includes(plainPassword), false);
    assert.equal(
      serializedResult.includes(persistedUser.passwordHash),
      false
    );
    const serializedAudit = JSON.stringify(persistedAudit);
    assert.equal(serializedAudit.includes(plainPassword), false);
    assert.equal(
      serializedAudit.includes(persistedUser.passwordHash),
      false
    );
  });

  it('aborts the transaction and rolls back admin creation if audit logging fails', async () => {
    const plainPassword = 'RollbackTestPassword!1';
    const harness = createTransactionalHarness({ shouldFailAudit: true });
    let disconnectCalled = false;

    await assert.rejects(
      () =>
        seedAdmin({
          envSource: {
            ADMIN_NAME: 'Initial Admin',
            ADMIN_EMAIL: 'admin@deployops.local',
            ADMIN_PASSWORD: plainPassword,
          },
          connect: async () => {},
          disconnect: async () => {
            disconnectCalled = true;
          },
          startSession: async () => harness.session,
          UserModel: harness.UserModel,
          writeAuditLog: harness.writeAuditWithAuditModel,
        }),
      (err) => {
        assert.match(err.message, /Audit write failed/);
        assert.equal(err.message.includes(plainPassword), false);
        return true;
      }
    );

    assert.equal(disconnectCalled, true);
    assert.deepEqual(harness.calls, [
      'startTransaction',
      'create',
      'audit',
      'abortTransaction',
      'endSession',
    ]);
    assert.equal(harness.committedUsers.length, 0);
    assert.equal(harness.committedAudits.length, 0);
    assert.equal(harness.getStagedUsers().length, 0);
    assert.equal(harness.getStagedAudits().length, 0);
  });

  it('attempts disconnect cleanup without hiding connection errors and skips user lookups on connect failure', async () => {
    let startSessionCalled = false;
    let findOneCalled = false;
    let createCalled = false;
    let disconnectCalled = false;

    await assert.rejects(
      () =>
        seedAdmin({
          envSource: {
            ADMIN_NAME: 'Initial Admin',
            ADMIN_EMAIL: 'admin@deployops.local',
            ADMIN_PASSWORD: 'StrongPassword123',
          },
          connect: async () => {
            throw new Error('Database connection failed: timeout');
          },
          disconnect: async () => {
            disconnectCalled = true;
            throw new Error('Disconnect cleanup failed');
          },
          startSession: async () => {
            startSessionCalled = true;
            return {};
          },
          UserModel: {
            findOne: async () => {
              findOneCalled = true;
              return null;
            },
            create: async () => {
              createCalled = true;
              return [];
            },
          },
        }),
      /Database connection failed: timeout/
    );

    assert.equal(disconnectCalled, true);
    assert.equal(startSessionCalled, false);
    assert.equal(findOneCalled, false);
    assert.equal(createCalled, false);
  });

  it('preserves the original write failure even when abort, endSession, and disconnect all throw', async () => {
    const plainPassword = 'CleanupMaskingTest!42';
    const harness = createTransactionalHarness({
      shouldFailCreate: true,
      shouldFailAbort: true,
      shouldFailEndSession: true,
    });
    let disconnectCalled = false;

    await assert.rejects(
      () =>
        seedAdmin({
          envSource: {
            ADMIN_NAME: 'Initial Admin',
            ADMIN_EMAIL: 'admin@deployops.local',
            ADMIN_PASSWORD: plainPassword,
          },
          connect: async () => {},
          disconnect: async () => {
            disconnectCalled = true;
            throw new Error('Disconnect failed');
          },
          startSession: async () => harness.session,
          UserModel: harness.UserModel,
          writeAuditLog: harness.writeAuditWithAuditModel,
        }),
      (err) => {
        assert.match(err.message, /Unexpected write failure/);
        assert.equal(err.message.includes(plainPassword), false);
        return true;
      }
    );

    assert.equal(disconnectCalled, true);
    assert.deepEqual(harness.calls, [
      'startTransaction',
      'create',
      'abortTransaction',
      'endSession',
    ]);
    assert.equal(harness.committedUsers.length, 0);
    assert.equal(harness.committedAudits.length, 0);
  });

  it('auditService.recordAuditLog preserves non-transactional calls when session is omitted', async () => {
    const originalCreate = AuditLog.create;
    const captured = [];
    AuditLog.create = async (...args) => {
      captured.push(args);
      return args[0];
    };

    try {
      await recordAuditLog({
        actor: null,
        action: 'SYSTEM_TEST',
        targetModel: 'System',
      });

      assert.equal(captured.length, 1);
      assert.equal(captured[0].length, 1);
      assert.equal(Array.isArray(captured[0][0]), false);
      assert.equal(captured[0][0].actorType, 'system');
    } finally {
      AuditLog.create = originalCreate;
    }
  });
});
