const { describe, it, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const express = require('express');
const mongoose = require('mongoose');

const app = require('../server');
const User = require('../models/User');
const AuditLog = require('../models/AuditLog');
const { loginUser } = require('../services/authService');
const {
  createAuthRateLimiter,
  createApiRateLimiter,
} = require('../middleware/rateLimitMiddleware');

const TEST_JWT_SECRET = 'phase2-unit-test-jwt-secret-key';

let server;
let baseUrl;
let originalJwtSecret;
let originalJwtExpiresIn;

const originalFindOne = User.findOne;
const originalCreate = User.create;
const originalFindById = User.findById;
const originalAuditCreate = AuditLog.create;
const originalMongooseStartSession = mongoose.startSession;

function unwrapCreateDoc(payload) {
  return Array.isArray(payload) ? payload[0] : payload;
}

function createMockSession(tracker = null) {
  const session = {
    id: `mock-session-${Math.random().toString(36).slice(2, 8)}`,
    startCalls: 0,
    commitCalls: 0,
    abortCalls: 0,
    endCalls: 0,
    startTransaction() {
      this.startCalls += 1;
      if (tracker) tracker.startCalls += 1;
    },
    async commitTransaction() {
      this.commitCalls += 1;
      if (tracker) tracker.commitCalls += 1;
    },
    async abortTransaction() {
      this.abortCalls += 1;
      if (tracker) tracker.abortCalls += 1;
    },
    async endSession() {
      this.endCalls += 1;
      if (tracker) tracker.endCalls += 1;
    },
  };
  if (tracker) {
    tracker.sessions.push(session);
  }
  return session;
}

function restoreUserModelMethods() {
  User.findOne = originalFindOne;
  User.create = originalCreate;
  User.findById = originalFindById;
  AuditLog.create = async (entry) => entry;
  mongoose.startSession = async () => createMockSession();
}

describe('Phase 2 Authentication API (offline HTTP tests)', () => {
  before(async () => {
    originalJwtSecret = process.env.JWT_SECRET;
    originalJwtExpiresIn = process.env.JWT_EXPIRES_IN;
    process.env.JWT_SECRET = TEST_JWT_SECRET;
    process.env.JWT_EXPIRES_IN = '30m';
    restoreUserModelMethods();

    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  after(async () => {
    User.findOne = originalFindOne;
    User.create = originalCreate;
    User.findById = originalFindById;
    AuditLog.create = originalAuditCreate;
    mongoose.startSession = originalMongooseStartSession;
    if (originalJwtSecret === undefined) {
      delete process.env.JWT_SECRET;
    } else {
      process.env.JWT_SECRET = originalJwtSecret;
    }
    if (originalJwtExpiresIn === undefined) {
      delete process.env.JWT_EXPIRES_IN;
    } else {
      process.env.JWT_EXPIRES_IN = originalJwtExpiresIn;
    }

    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  afterEach(() => {
    restoreUserModelMethods();
  });

  it('POST /api/auth/register creates a viewer account, hashes password, normalizes email, omits passwordHash, and logs USER_REGISTERED', async () => {
    let createdPayload = null;
    const auditCalls = [];
    const seenSessions = [];
    const tracker = {
      sessions: [],
      startCalls: 0,
      commitCalls: 0,
      abortCalls: 0,
      endCalls: 0,
    };

    mongoose.startSession = async () => createMockSession(tracker);
    User.findOne = async () => null;
    User.create = async (payload, opts) => {
      const docPayload = unwrapCreateDoc(payload);
      createdPayload = docPayload;
      seenSessions.push(opts?.session);
      const createdUser = new User({
        _id: new mongoose.Types.ObjectId(),
        name: docPayload.name,
        email: docPayload.email,
        passwordHash: docPayload.passwordHash,
        role: docPayload.role,
        isActive: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      return Array.isArray(payload) ? [createdUser] : createdUser;
    };
    AuditLog.create = async (entry, opts) => {
      const normalized = unwrapCreateDoc(entry);
      seenSessions.push(opts?.session);
      auditCalls.push(normalized);
      return entry;
    };

    const res = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: '  Priya Nair  ',
        email: '  Priya.Nair@Example.COM  ',
        password: 'StrongPassword123',
      }),
    });

    const data = await res.json();
    assert.equal(res.status, 201);
    assert.equal(data.success, true);
    assert.equal(data.user.name, 'Priya Nair');
    assert.equal(data.user.email, 'priya.nair@example.com');
    assert.equal(data.user.role, 'viewer');
    assert.equal('passwordHash' in data.user, false);
    assert.equal('__v' in data.user, false);

    assert.ok(createdPayload);
    assert.equal(createdPayload.role, 'viewer');
    assert.notEqual(createdPayload.passwordHash, 'StrongPassword123');
    const matches = await bcrypt.compare(
      'StrongPassword123',
      createdPayload.passwordHash
    );
    assert.equal(matches, true);

    assert.equal(auditCalls.length, 1);
    assert.equal(String(auditCalls[0].actor), data.user.id);
    assert.equal(auditCalls[0].actorType, 'user');
    assert.equal(auditCalls[0].action, 'USER_REGISTERED');
    assert.equal(auditCalls[0].targetModel, 'User');
    assert.equal(String(auditCalls[0].targetId), data.user.id);
    assert.equal(auditCalls[0].status, 'success');
    assert.ok(auditCalls[0].ipAddress);
    assert.equal('password' in auditCalls[0].metadata, false);
    assert.equal('passwordHash' in auditCalls[0].metadata, false);

    assert.equal(tracker.startCalls, 1);
    assert.equal(tracker.commitCalls, 1);
    assert.equal(tracker.abortCalls, 0);
    assert.equal(tracker.endCalls, 1);
    assert.equal(seenSessions.length, 2);
    assert.ok(seenSessions[0]);
    assert.ok(seenSessions.every((s) => s === tracker.sessions[0]));

    // Rate-limit headers are attached to auth endpoints.
    assert.ok(res.headers.get('ratelimit-policy'));
  });

  it('POST /api/auth/register ignores supplied admin or developer roles and forces viewer', async () => {
    for (const attemptedRole of ['admin', 'developer']) {
      let createdRole = null;

      User.findOne = async () => null;
      User.create = async (payload) => {
        const docPayload = unwrapCreateDoc(payload);
        createdRole = docPayload.role;
        const createdUser = new User({
          _id: new mongoose.Types.ObjectId(),
          name: docPayload.name,
          email: docPayload.email,
          passwordHash: docPayload.passwordHash,
          role: docPayload.role,
          isActive: true,
        });
        return Array.isArray(payload) ? [createdUser] : createdUser;
      };

      const res = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Role Escalation Test',
          email: `test-${attemptedRole}@example.com`,
          password: 'StrongPassword123',
          role: attemptedRole,
        }),
      });

      const data = await res.json();
      assert.equal(res.status, 201);
      assert.equal(createdRole, 'viewer');
      assert.equal(data.user.role, 'viewer');
      assert.equal('passwordHash' in data.user, false);
    }
  });

  it('POST /api/auth/register rejects passwords shorter than 8 characters with 400', async () => {
    const res = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Short Pass',
        email: 'short@example.com',
        password: '1234567',
      }),
    });

    const data = await res.json();
    assert.equal(res.status, 400);
    assert.equal(data.success, false);
    assert.equal(data.message, 'Validation failed');
  });

  it('POST /api/auth/register returns 409 for duplicate email', async () => {
    User.findOne = async () => ({
      _id: new mongoose.Types.ObjectId(),
      email: 'existing@example.com',
    });

    const res = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Existing User',
        email: 'EXISTING@example.com',
        password: 'StrongPassword123',
      }),
    });

    const data = await res.json();
    assert.equal(res.status, 409);
    assert.equal(data.success, false);
    assert.match(data.message, /already exists/i);
  });

  it('POST /api/auth/register aborts transaction and rolls back User creation when AuditLog.create fails', async () => {
    const tracker = {
      sessions: [],
      startCalls: 0,
      commitCalls: 0,
      abortCalls: 0,
      endCalls: 0,
    };
    const seenSessions = [];
    const committedUsers = new Map();
    let stagedUsers = [];
    const committedAudits = [];

    mongoose.startSession = async () => {
      const session = createMockSession(tracker);
      const origCommit = session.commitTransaction.bind(session);
      const origAbort = session.abortTransaction.bind(session);
      session.commitTransaction = async () => {
        for (const u of stagedUsers) {
          committedUsers.set(u.email, u);
        }
        stagedUsers = [];
        await origCommit();
      };
      session.abortTransaction = async () => {
        stagedUsers = [];
        await origAbort();
      };
      return session;
    };

    User.findOne = async ({ email }) => committedUsers.get(email) || null;
    User.create = async (payload, opts) => {
      const docPayload = unwrapCreateDoc(payload);
      seenSessions.push(opts?.session);
      const createdUser = new User({
        _id: new mongoose.Types.ObjectId(),
        name: docPayload.name,
        email: docPayload.email,
        passwordHash: docPayload.passwordHash,
        role: docPayload.role,
        isActive: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      stagedUsers.push(createdUser);
      return Array.isArray(payload) ? [createdUser] : createdUser;
    };
    AuditLog.create = async (_entry, opts) => {
      seenSessions.push(opts?.session);
      throw new Error('Registration audit database failure');
    };

    const failRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Rollback User',
        email: 'rollback-user@example.com',
        password: 'StrongPassword123',
      }),
    });
    const failData = await failRes.json();

    assert.equal(failRes.status, 500);
    assert.equal(failData.success, false);
    assert.equal(failData.message, 'Internal server error');
    assert.equal(
      JSON.stringify(failData).includes('Registration audit database failure'),
      false
    );
    assert.equal(committedUsers.size, 0);
    assert.equal(stagedUsers.length, 0);
    assert.equal(tracker.startCalls, 1);
    assert.equal(tracker.commitCalls, 0);
    assert.equal(tracker.abortCalls, 1);
    assert.equal(tracker.endCalls, 1);
    assert.equal(seenSessions.length, 2);
    assert.ok(seenSessions[0]);
    assert.ok(seenSessions.every((s) => s === tracker.sessions[0]));

    // Subsequent retry succeeds cleanly because the aborted registration was not persisted.
    AuditLog.create = async (entry, opts) => {
      const normalized = unwrapCreateDoc(entry);
      committedAudits.push({ entry: normalized, session: opts?.session });
      return entry;
    };

    const retryRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Rollback User',
        email: 'rollback-user@example.com',
        password: 'StrongPassword123',
      }),
    });
    const retryData = await retryRes.json();

    assert.equal(retryRes.status, 201);
    assert.equal(retryData.user.email, 'rollback-user@example.com');
    assert.equal(committedUsers.size, 1);
    assert.equal(committedAudits.length, 1);
    assert.equal(committedAudits[0].entry.action, 'USER_REGISTERED');
    assert.equal(committedAudits[0].session, tracker.sessions[1]);
    assert.equal(tracker.commitCalls, 1);
    assert.equal(tracker.abortCalls, 1);
    assert.equal(tracker.endCalls, 2);
  });

  it('POST /api/auth/register aborts transaction and returns 409 on duplicate-key error inside transaction', async () => {
    const tracker = {
      sessions: [],
      startCalls: 0,
      commitCalls: 0,
      abortCalls: 0,
      endCalls: 0,
    };
    let auditCalled = false;

    mongoose.startSession = async () => createMockSession(tracker);
    User.findOne = async () => null;
    User.create = async () => {
      const dupErr = new Error('E11000 duplicate key error');
      dupErr.code = 11000;
      dupErr.keyPattern = { email: 1 };
      throw dupErr;
    };
    AuditLog.create = async () => {
      auditCalled = true;
      return [];
    };

    const res = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Concurrent User',
        email: 'concurrent@example.com',
        password: 'StrongPassword123',
      }),
    });
    const data = await res.json();

    assert.equal(res.status, 409);
    assert.equal(data.success, false);
    assert.match(data.message, /email already exists/i);
    assert.equal(auditCalled, false);
    assert.equal(tracker.startCalls, 1);
    assert.equal(tracker.commitCalls, 0);
    assert.equal(tracker.abortCalls, 1);
    assert.equal(tracker.endCalls, 1);
  });

  it('POST /api/auth/login selects +passwordHash, verifies bcrypt, signs HS256 JWT (30m), omits passwordHash, and logs LOGIN_SUCCESS', async () => {
    const passwordHash = await bcrypt.hash('ValidPass123!', 10);
    const userId = new mongoose.Types.ObjectId();
    let selectedField = null;
    let savedLogin = false;
    const auditCalls = [];
    const seenSessions = [];
    const tracker = {
      sessions: [],
      startCalls: 0,
      commitCalls: 0,
      abortCalls: 0,
      endCalls: 0,
    };

    mongoose.startSession = async () => createMockSession(tracker);

    const mockUser = new User({
      _id: userId,
      name: 'Dev User',
      email: 'dev@example.com',
      passwordHash,
      role: 'developer',
      isActive: true,
    });
    mockUser.save = async (opts) => {
      savedLogin = true;
      seenSessions.push(opts?.session);
      return mockUser;
    };

    User.findOne = () => ({
      select: async (field) => {
        selectedField = field;
        return mockUser;
      },
    });
    AuditLog.create = async (entry, opts) => {
      const normalized = unwrapCreateDoc(entry);
      seenSessions.push(opts?.session);
      auditCalls.push(normalized);
      return entry;
    };

    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: '  DEV@Example.com ',
        password: 'ValidPass123!',
      }),
    });

    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.success, true);
    assert.equal(selectedField, '+passwordHash');
    assert.equal(savedLogin, true);
    assert.ok(mockUser.lastLoginAt instanceof Date);
    assert.ok(data.token);
    assert.equal(data.user.email, 'dev@example.com');
    assert.equal(data.user.role, 'developer');
    assert.equal('passwordHash' in data.user, false);
    assert.equal('__v' in data.user, false);

    const decodedFull = jwt.verify(data.token, TEST_JWT_SECRET, {
      algorithms: ['HS256'],
      complete: true,
    });
    assert.equal(decodedFull.header.alg, 'HS256');
    assert.equal(decodedFull.payload.sub, String(userId));
    assert.equal(decodedFull.payload.role, 'developer');
    // 30m = 1800 seconds between iat and exp
    assert.equal(decodedFull.payload.exp - decodedFull.payload.iat, 1800);

    assert.equal(auditCalls.length, 1);
    assert.equal(String(auditCalls[0].actor), String(userId));
    assert.equal(auditCalls[0].actorType, 'user');
    assert.equal(auditCalls[0].action, 'LOGIN_SUCCESS');
    assert.equal(auditCalls[0].targetModel, 'User');
    assert.equal(String(auditCalls[0].targetId), String(userId));
    assert.equal(auditCalls[0].status, 'success');
    assert.ok(auditCalls[0].ipAddress);
    assert.equal('token' in auditCalls[0].metadata, false);
    assert.equal('password' in auditCalls[0].metadata, false);
    assert.equal('passwordHash' in auditCalls[0].metadata, false);

    assert.equal(tracker.startCalls, 1);
    assert.equal(tracker.commitCalls, 1);
    assert.equal(tracker.abortCalls, 0);
    assert.equal(tracker.endCalls, 1);
    assert.equal(seenSessions.length, 2);
    assert.ok(seenSessions[0]);
    assert.ok(seenSessions.every((s) => s === tracker.sessions[0]));
  });

  it('POST /api/auth/login aborts transaction, rolls back lastLoginAt, and returns no JWT when LOGIN_SUCCESS audit write fails', async () => {
    const passwordHash = await bcrypt.hash('ValidPass123!', 10);
    const userId = new mongoose.Types.ObjectId();
    const tracker = {
      sessions: [],
      startCalls: 0,
      commitCalls: 0,
      abortCalls: 0,
      endCalls: 0,
    };
    const seenSessions = [];

    // In-memory staged vs. committed simulation for transactional rollback verification.
    let committedLastLoginAt = null;
    let stagedLastLoginAt = null;

    mongoose.startSession = async () => {
      const session = createMockSession(tracker);
      const origCommit = session.commitTransaction.bind(session);
      const origAbort = session.abortTransaction.bind(session);
      session.commitTransaction = async () => {
        if (stagedLastLoginAt !== null) {
          committedLastLoginAt = stagedLastLoginAt;
          stagedLastLoginAt = null;
        }
        await origCommit();
      };
      session.abortTransaction = async () => {
        stagedLastLoginAt = null;
        await origAbort();
      };
      return session;
    };

    const mockUser = new User({
      _id: userId,
      name: 'Dev Rollback',
      email: 'dev-rollback@example.com',
      passwordHash,
      role: 'developer',
      isActive: true,
      lastLoginAt: committedLastLoginAt,
    });
    mockUser.save = async (opts) => {
      seenSessions.push(opts?.session);
      stagedLastLoginAt = mockUser.lastLoginAt;
      return mockUser;
    };

    User.findOne = () => ({
      select: async () => mockUser,
    });
    AuditLog.create = async (_entry, opts) => {
      seenSessions.push(opts?.session);
      throw new Error('Sensitive internal LOGIN_SUCCESS DB error');
    };

    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'dev-rollback@example.com',
        password: 'ValidPass123!',
      }),
    });
    const data = await res.json();

    assert.equal(res.status, 500);
    assert.equal(data.success, false);
    assert.equal(data.message, 'Internal server error');
    assert.equal('token' in data, false);
    assert.equal(
      JSON.stringify(data).includes('Sensitive internal LOGIN_SUCCESS DB error'),
      false
    );
    assert.equal(committedLastLoginAt, null);
    assert.equal(stagedLastLoginAt, null);
    assert.equal(tracker.startCalls, 1);
    assert.equal(tracker.commitCalls, 0);
    assert.equal(tracker.abortCalls, 1);
    assert.equal(tracker.endCalls, 1);
    assert.equal(seenSessions.length, 2);
    assert.ok(seenSessions[0]);
    assert.ok(seenSessions.every((s) => s === tracker.sessions[0]));
  });

  it('loginUser reuses caller transaction session without starting nested transactions', async () => {
    const passwordHash = await bcrypt.hash('ValidPass123!', 10);
    const userId = new mongoose.Types.ObjectId();
    const outerTracker = {
      sessions: [],
      startCalls: 0,
      commitCalls: 0,
      abortCalls: 0,
      endCalls: 0,
    };
    const outerSession = createMockSession(outerTracker);
    let startSessionCalled = false;
    const seenSessions = [];

    mongoose.startSession = async () => {
      startSessionCalled = true;
      return createMockSession();
    };

    const mockUser = new User({
      _id: userId,
      name: 'Outer Session User',
      email: 'outer-session@example.com',
      passwordHash,
      role: 'viewer',
      isActive: true,
    });
    mockUser.save = async (opts) => {
      seenSessions.push(opts?.session);
      return mockUser;
    };

    User.findOne = () => ({
      select: async () => mockUser,
    });
    AuditLog.create = async (entry, opts) => {
      seenSessions.push(opts?.session);
      return entry;
    };

    const result = await loginUser({
      email: 'outer-session@example.com',
      password: 'ValidPass123!',
      ipAddress: '127.0.0.1',
      session: outerSession,
    });

    assert.ok(result.token);
    assert.equal(result.user.email, 'outer-session@example.com');
    assert.equal(startSessionCalled, false);
    assert.equal(outerTracker.startCalls, 0);
    assert.equal(outerTracker.commitCalls, 0);
    assert.equal(outerTracker.abortCalls, 0);
    assert.equal(outerTracker.endCalls, 0);
    assert.equal(seenSessions.length, 2);
    assert.ok(seenSessions.every((s) => s === outerSession));
  });

  it('POST /api/auth/login returns uniform 401 and logs LOGIN_FAILED for unknown and known users', async () => {
    const auditCalls = [];
    AuditLog.create = async (entry) => {
      auditCalls.push(entry);
      return entry;
    };

    User.findOne = () => ({
      select: async () => null,
    });

    const unknownRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'nobody@example.com',
        password: 'SomePassword123',
      }),
    });
    const unknownData = await unknownRes.json();
    assert.equal(unknownRes.status, 401);

    const knownUserId = new mongoose.Types.ObjectId();
    const passwordHash = await bcrypt.hash('CorrectPassword123', 10);
    const mockUser = new User({
      _id: knownUserId,
      name: 'Existing',
      email: 'existing@example.com',
      passwordHash,
      role: 'viewer',
      isActive: true,
    });

    User.findOne = () => ({
      select: async () => mockUser,
    });

    const wrongPassRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'existing@example.com',
        password: 'WrongPassword123',
      }),
    });
    const wrongPassData = await wrongPassRes.json();
    assert.equal(wrongPassRes.status, 401);
    assert.equal(unknownData.message, wrongPassData.message);

    assert.equal(auditCalls.length, 2);
    // Unknown user: null actor, system actorType
    assert.equal(auditCalls[0].actor, null);
    assert.equal(auditCalls[0].actorType, 'system');
    assert.equal(auditCalls[0].action, 'LOGIN_FAILED');
    assert.equal(auditCalls[0].targetModel, 'User');
    assert.equal(auditCalls[0].targetId, null);
    assert.equal(auditCalls[0].status, 'failure');
    assert.ok(auditCalls[0].ipAddress);

    // Known user with wrong password: user actor, user actorType
    assert.equal(String(auditCalls[1].actor), String(knownUserId));
    assert.equal(auditCalls[1].actorType, 'user');
    assert.equal(auditCalls[1].action, 'LOGIN_FAILED');
    assert.equal(String(auditCalls[1].targetId), String(knownUserId));
    assert.equal(auditCalls[1].status, 'failure');
    assert.deepEqual(auditCalls[0].metadata, auditCalls[1].metadata);
  });

  it('POST /api/auth/login rejects inactive accounts and logs LOGIN_BLOCKED_INACTIVE', async () => {
    const inactiveId = new mongoose.Types.ObjectId();
    const passwordHash = await bcrypt.hash('CorrectPassword123', 10);
    const auditCalls = [];
    const inactiveUser = new User({
      _id: inactiveId,
      name: 'Inactive User',
      email: 'inactive@example.com',
      passwordHash,
      role: 'viewer',
      isActive: false,
    });

    User.findOne = () => ({
      select: async () => inactiveUser,
    });
    AuditLog.create = async (entry) => {
      auditCalls.push(entry);
      return entry;
    };

    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'inactive@example.com',
        password: 'CorrectPassword123',
      }),
    });

    const data = await res.json();
    assert.equal(res.status, 403);
    assert.equal(data.success, false);
    assert.match(data.message, /inactive/i);

    assert.equal(auditCalls.length, 1);
    assert.equal(String(auditCalls[0].actor), String(inactiveId));
    assert.equal(auditCalls[0].actorType, 'user');
    assert.equal(auditCalls[0].action, 'LOGIN_BLOCKED_INACTIVE');
    assert.equal(auditCalls[0].targetModel, 'User');
    assert.equal(String(auditCalls[0].targetId), String(inactiveId));
    assert.equal(auditCalls[0].status, 'failure');
    assert.ok(auditCalls[0].ipAddress);
  });

  it('GET /api/auth/me returns serialized user for valid Bearer token without passwordHash', async () => {
    const userId = new mongoose.Types.ObjectId();
    const userDoc = new User({
      _id: userId,
      name: 'Active Viewer',
      email: 'viewer@example.com',
      passwordHash: '$2b$10$hiddenhash',
      role: 'viewer',
      isActive: true,
    });

    User.findById = async (id) => (id === String(userId) ? userDoc : null);

    const token = jwt.sign({ sub: String(userId), role: 'viewer' }, TEST_JWT_SECRET, {
      expiresIn: '30m',
    });

    const res = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });

    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.success, true);
    assert.equal(data.user.id, String(userId));
    assert.equal(data.user.email, 'viewer@example.com');
    assert.equal(data.user.role, 'viewer');
    assert.equal('passwordHash' in data.user, false);
    assert.equal('__v' in data.user, false);
  });

  it('GET /api/auth/me rejects missing, invalid, expired, unknown-user, and inactive-user tokens', async () => {
    const missingRes = await fetch(`${baseUrl}/api/auth/me`);
    assert.equal(missingRes.status, 401);

    const invalidRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: 'Bearer not-a-valid-jwt' },
    });
    assert.equal(invalidRes.status, 401);

    const expiredToken = jwt.sign(
      { sub: String(new mongoose.Types.ObjectId()), role: 'viewer' },
      TEST_JWT_SECRET,
      { expiresIn: -10 }
    );
    const expiredRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${expiredToken}` },
    });
    const expiredData = await expiredRes.json();
    assert.equal(expiredRes.status, 401);
    assert.match(expiredData.message, /expired/i);

    const unknownUserId = new mongoose.Types.ObjectId();
    User.findById = async () => null;
    const unknownToken = jwt.sign(
      { sub: String(unknownUserId), role: 'viewer' },
      TEST_JWT_SECRET,
      { expiresIn: '30m' }
    );
    const unknownUserRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${unknownToken}` },
    });
    assert.equal(unknownUserRes.status, 401);

    const inactiveUserId = new mongoose.Types.ObjectId();
    User.findById = async () =>
      new User({
        _id: inactiveUserId,
        name: 'Disabled User',
        email: 'disabled@example.com',
        passwordHash: '$2b$10$hidden',
        role: 'viewer',
        isActive: false,
      });
    const inactiveToken = jwt.sign(
      { sub: String(inactiveUserId), role: 'viewer' },
      TEST_JWT_SECRET,
      { expiresIn: '30m' }
    );
    const inactiveRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${inactiveToken}` },
    });
    assert.equal(inactiveRes.status, 403);
  });

  it('enforces auth rate limiting with HTTP 429 when limit is exceeded', async () => {
    const miniApp = express();
    miniApp.post(
      '/limited',
      createAuthRateLimiter({ windowMs: 60_000, limit: 2 }),
      (_req, res) => res.status(200).json({ ok: true })
    );

    const miniServer = await new Promise((resolve) => {
      const srv = miniApp.listen(0, '127.0.0.1', () => resolve(srv));
    });

    try {
      const { port } = miniServer.address();
      const url = `http://127.0.0.1:${port}/limited`;

      const r1 = await fetch(url, { method: 'POST' });
      const r2 = await fetch(url, { method: 'POST' });
      const r3 = await fetch(url, { method: 'POST' });
      const d3 = await r3.json();

      assert.equal(r1.status, 200);
      assert.equal(r2.status, 200);
      assert.equal(r3.status, 429);
      assert.equal(d3.success, false);
    } finally {
      await new Promise((resolve) => miniServer.close(resolve));
    }
  });

  it('rejects JWT tokens signed with HS512 (algorithm pinning to HS256)', async () => {
    const userId = new mongoose.Types.ObjectId();
    let userQueried = false;
    User.findById = async () => {
      userQueried = true;
      return null;
    };

    const hs512Token = jwt.sign(
      { sub: String(userId), role: 'admin' },
      TEST_JWT_SECRET,
      { algorithm: 'HS512', expiresIn: '30m' }
    );

    const res = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${hs512Token}` },
    });
    const data = await res.json();

    assert.equal(res.status, 401);
    assert.equal(data.success, false);
    assert.equal(userQueried, false);
  });

  it('handles audit write failures safely during login without exposing internal details', async () => {
    User.findOne = () => ({
      select: async () => null,
    });
    AuditLog.create = async () => {
      throw new Error('Sensitive internal DB connection detail');
    };

    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'nobody@example.com',
        password: 'SomePassword123',
      }),
    });
    const data = await res.json();

    assert.equal(res.status, 500);
    assert.equal(data.success, false);
    assert.equal(data.message, 'Internal server error');
    assert.equal(
      JSON.stringify(data).includes('Sensitive internal DB connection detail'),
      false
    );
  });

  it('enforces general /api rate limiting with consistent error format', async () => {
    // Main app attaches general rate-limit headers on /api routes (e.g. /api/auth/me)
    const apiRes = await fetch(`${baseUrl}/api/auth/me`);
    assert.equal(apiRes.status, 401);
    assert.match(apiRes.headers.get('ratelimit-policy') || '', /q=300;\s*w=900/);

    const miniApp = express();
    miniApp.use(
      '/api',
      createApiRateLimiter({ windowMs: 60_000, limit: 2 })
    );
    miniApp.get('/api/ping', (_req, res) => res.status(200).json({ ok: true }));

    const miniServer = await new Promise((resolve) => {
      const srv = miniApp.listen(0, '127.0.0.1', () => resolve(srv));
    });

    try {
      const { port } = miniServer.address();
      const url = `http://127.0.0.1:${port}/api/ping`;

      const r1 = await fetch(url);
      const r2 = await fetch(url);
      const r3 = await fetch(url);
      const d3 = await r3.json();

      assert.equal(r1.status, 200);
      assert.equal(r2.status, 200);
      assert.equal(r3.status, 429);
      assert.deepEqual(d3, {
        success: false,
        message: 'Too many requests. Please try again later.',
      });
    } finally {
      await new Promise((resolve) => miniServer.close(resolve));
    }
  });

  // Placed at the end of auth.test.js (which runs in its own isolated test process)
  // so exhausting the in-memory limiters never affects earlier tests.
  it('enforces actual auth rate limit (20 per 15m) on POST /api/auth/login with HTTP 429', async () => {
    let hit429 = null;
    let requestCount = 0;
    let policyHeader = '';

    for (let i = 0; i < 25; i += 1) {
      const res = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'bad-email', password: '' }),
      });
      requestCount += 1;

      if (res.status === 429) {
        hit429 = {
          status: res.status,
          body: await res.json(),
        };
        break;
      }

      policyHeader = res.headers.get('ratelimit-policy') || policyHeader;
      assert.equal(res.status, 400);
    }

    assert.ok(hit429, 'Expected /api/auth/login to return HTTP 429 after exceeding limit');
    assert.ok(requestCount <= 21, `Expected 429 within 21 requests, got ${requestCount}`);
    assert.match(policyHeader, /q=20;\s*w=900/);
    assert.deepEqual(hit429.body, {
      success: false,
      message: 'Too many authentication attempts. Please try again later.',
    });
  });

  it('enforces actual general /api rate limit (300 per 15m) on /api/auth/me with HTTP 429', async () => {
    let hit429 = null;
    let requestCount = 0;
    let policyHeader = '';

    for (let i = 0; i < 305; i += 1) {
      const res = await fetch(`${baseUrl}/api/auth/me`);
      requestCount += 1;

      if (res.status === 429) {
        hit429 = {
          status: res.status,
          body: await res.json(),
        };
        break;
      }

      policyHeader = res.headers.get('ratelimit-policy') || policyHeader;
      assert.equal(res.status, 401);
    }

    assert.ok(hit429, 'Expected /api/auth/me to return HTTP 429 after exceeding limit');
    assert.ok(requestCount <= 301, `Expected 429 within 301 requests, got ${requestCount}`);
    assert.match(policyHeader, /q=300;\s*w=900/);
    assert.deepEqual(hit429.body, {
      success: false,
      message: 'Too many requests. Please try again later.',
    });
  });

  it('GET /api/health bypasses the general /api rate limiter even after /api limit is exhausted', async () => {
    for (let i = 0; i < 5; i += 1) {
      const res = await fetch(`${baseUrl}/api/health`);
      const body = await res.json();

      assert.equal(res.status, 200);
      assert.equal(body.status, 'ok');
      assert.equal(body.message, 'DeployOps API is running');
      assert.equal(res.headers.get('ratelimit-policy'), null);
    }
  });
});
