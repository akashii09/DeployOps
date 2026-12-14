const { describe, it, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

const app = require('../server');
const User = require('../models/User');
const AuditLog = require('../models/AuditLog');
const { serializeAuditLog } = require('../utils/auditLogSerializer');

const TEST_JWT_SECRET = 'audit-logs-test-jwt-secret-key-32';

const adminId = new mongoose.Types.ObjectId();
const developerId = new mongoose.Types.ObjectId();
const viewerId = new mongoose.Types.ObjectId();

const usersById = new Map([
  [
    String(adminId),
    new User({
      _id: adminId,
      name: 'Admin User',
      email: 'admin@example.com',
      passwordHash: '$2b$10$hash',
      role: 'admin',
      isActive: true,
    }),
  ],
  [
    String(developerId),
    new User({
      _id: developerId,
      name: 'Dev User',
      email: 'dev@example.com',
      passwordHash: '$2b$10$hash',
      role: 'developer',
      isActive: true,
    }),
  ],
  [
    String(viewerId),
    new User({
      _id: viewerId,
      name: 'Viewer User',
      email: 'viewer@example.com',
      passwordHash: '$2b$10$hash',
      role: 'viewer',
      isActive: true,
    }),
  ],
]);

function signToken(user) {
  return jwt.sign(
    { sub: String(user._id), role: user.role },
    TEST_JWT_SECRET,
    { algorithm: 'HS256', expiresIn: '30m' }
  );
}

function createAuditQueryStub(records, capture = {}) {
  const query = {
    sort(sortArg) {
      capture.sort = sortArg;
      return query;
    },
    skip(skipArg) {
      capture.skip = skipArg;
      return query;
    },
    limit(limitArg) {
      capture.limit = limitArg;
      return Promise.resolve(records);
    },
  };
  return query;
}

let server;
let baseUrl;
let originalJwtSecret;

const originalUserFindById = User.findById;
const originalAuditCountDocuments = AuditLog.countDocuments;
const originalAuditFind = AuditLog.find;
const originalAuditCreate = AuditLog.create;

function restoreModelMethods() {
  User.findById = async (id) => usersById.get(String(id)) || null;
  AuditLog.countDocuments = originalAuditCountDocuments;
  AuditLog.find = originalAuditFind;
  AuditLog.create = originalAuditCreate;
}

describe('Admin Audit Logs API (GET /api/audit-logs)', () => {
  before(async () => {
    originalJwtSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = TEST_JWT_SECRET;

    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  after(async () => {
    User.findById = originalUserFindById;
    AuditLog.countDocuments = originalAuditCountDocuments;
    AuditLog.find = originalAuditFind;
    AuditLog.create = originalAuditCreate;

    if (originalJwtSecret === undefined) {
      delete process.env.JWT_SECRET;
    } else {
      process.env.JWT_SECRET = originalJwtSecret;
    }

    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  afterEach(() => {
    restoreModelMethods();
  });

  it('returns 401 for unauthenticated requests', async () => {
    const res = await fetch(`${baseUrl}/api/audit-logs`);
    const body = await res.json();

    assert.equal(res.status, 401);
    assert.equal(body.success, false);
  });

  it('returns 403 for developer and viewer requests without querying AuditLog', async () => {
    let queryCalled = false;
    AuditLog.countDocuments = async () => {
      queryCalled = true;
      return 0;
    };
    AuditLog.find = () => {
      queryCalled = true;
      return createAuditQueryStub([]);
    };

    const devToken = signToken(usersById.get(String(developerId)));
    const devRes = await fetch(`${baseUrl}/api/audit-logs`, {
      headers: { Authorization: `Bearer ${devToken}` },
    });
    const devBody = await devRes.json();
    assert.equal(devRes.status, 403);
    assert.equal(devBody.success, false);

    const viewerToken = signToken(usersById.get(String(viewerId)));
    const viewerRes = await fetch(`${baseUrl}/api/audit-logs`, {
      headers: { Authorization: `Bearer ${viewerToken}` },
    });
    const viewerBody = await viewerRes.json();
    assert.equal(viewerRes.status, 403);
    assert.equal(viewerBody.success, false);

    assert.equal(queryCalled, false);
  });

  it('returns 200 with paginated audit logs, default sorting/limits, and safe DTO serialization for admin', async () => {
    const targetId = new mongoose.Types.ObjectId();
    const logOneId = new mongoose.Types.ObjectId();
    const logTwoId = new mongoose.Types.ObjectId();
    const capture = {};

    const sampleDocs = [
      {
        _id: logOneId,
        __v: 0,
        actor: adminId,
        actorType: 'user',
        action: 'DEPLOYMENT_CREATED',
        targetModel: 'Deployment',
        targetId,
        status: 'success',
        ipAddress: '127.0.0.1',
        metadata: {
          version: 'v1.2.0',
          environment: 'production',
        },
        createdAt: new Date('2026-12-14T01:00:00.000Z'),
      },
      {
        _id: logTwoId,
        __v: 0,
        actor: null,
        actorType: 'system',
        action: 'LOGIN_FAILED',
        targetModel: 'User',
        targetId: null,
        status: 'failure',
        ipAddress: '10.0.0.5',
        metadata: {
          reason: 'invalid_credentials',
        },
        createdAt: new Date('2026-12-14T00:30:00.000Z'),
      },
    ];

    AuditLog.countDocuments = async (filter) => {
      capture.countFilter = filter;
      return 2;
    };
    AuditLog.find = (filter) => {
      capture.findFilter = filter;
      return createAuditQueryStub(sampleDocs, capture);
    };

    const adminToken = signToken(usersById.get(String(adminId)));
    const res = await fetch(`${baseUrl}/api/audit-logs`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.equal(body.success, true);
    assert.deepEqual(capture.countFilter, {});
    assert.deepEqual(capture.findFilter, {});
    assert.deepEqual(capture.sort, { createdAt: -1 });
    assert.equal(capture.skip, 0);
    assert.equal(capture.limit, 20);

    assert.deepEqual(body.pagination, {
      page: 1,
      limit: 20,
      total: 2,
      totalPages: 1,
    });
    assert.equal(body.data.length, 2);

    assert.deepEqual(body.data[0], {
      id: String(logOneId),
      actor: String(adminId),
      actorType: 'user',
      action: 'DEPLOYMENT_CREATED',
      targetModel: 'Deployment',
      targetId: String(targetId),
      status: 'success',
      ipAddress: '127.0.0.1',
      metadata: {
        version: 'v1.2.0',
        environment: 'production',
      },
      createdAt: '2026-12-14T01:00:00.000Z',
    });
    assert.equal('_id' in body.data[0], false);
    assert.equal('__v' in body.data[0], false);
    assert.equal(body.data[1].actor, null);
    assert.equal(body.data[1].targetId, null);
  });

  it('applies pagination, filters, date ranges, and allowlisted sorting accurately', async () => {
    const filterActorId = String(developerId);
    const filterTargetId = String(new mongoose.Types.ObjectId());
    const capture = {};

    AuditLog.countDocuments = async (filter) => {
      capture.countFilter = filter;
      return 45;
    };
    AuditLog.find = (filter) => {
      capture.findFilter = filter;
      return createAuditQueryStub([], capture);
    };

    const adminToken = signToken(usersById.get(String(adminId)));
    const params = new URLSearchParams({
      page: '2',
      limit: '10',
      action: 'service_updated',
      targetModel: 'Service',
      targetId: filterTargetId,
      actor: filterActorId,
      actorType: 'user',
      status: 'success',
      from: '2026-12-01T00:00:00.000Z',
      to: '2026-12-14T23:59:59.000Z',
      sortBy: 'action',
      sortOrder: 'asc',
    });

    const res = await fetch(`${baseUrl}/api/audit-logs?${params.toString()}`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.deepEqual(body.pagination, {
      page: 2,
      limit: 10,
      total: 45,
      totalPages: 5,
    });
    assert.equal(capture.skip, 10);
    assert.equal(capture.limit, 10);
    assert.deepEqual(capture.sort, { action: 1 });
    assert.deepEqual(capture.findFilter, {
      action: 'SERVICE_UPDATED',
      targetModel: 'Service',
      targetId: filterTargetId,
      actor: filterActorId,
      actorType: 'user',
      status: 'success',
      createdAt: {
        $gte: new Date('2026-12-01T00:00:00.000Z'),
        $lte: new Date('2026-12-14T23:59:59.000Z'),
      },
    });
  });

  it('supports limit boundary values (1 and 100) and empty results with totalPages: 0', async () => {
    const capture = {};
    AuditLog.countDocuments = async () => 0;
    AuditLog.find = () => createAuditQueryStub([], capture);

    const adminToken = signToken(usersById.get(String(adminId)));
    const resMin = await fetch(`${baseUrl}/api/audit-logs?page=1&limit=1`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const minBody = await resMin.json();
    assert.equal(resMin.status, 200);
    assert.deepEqual(minBody, {
      success: true,
      data: [],
      pagination: {
        page: 1,
        limit: 1,
        total: 0,
        totalPages: 0,
      },
    });

    const resMax = await fetch(`${baseUrl}/api/audit-logs?page=1&limit=100`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const maxBody = await resMax.json();
    assert.equal(resMax.status, 200);
    assert.equal(capture.limit, 100);
    assert.equal(maxBody.pagination.limit, 100);
  });

  it('rejects invalid pagination, sort fields, dates, ObjectIds, and unknown/operator query params with 400', async () => {
    let dbQueried = false;
    AuditLog.countDocuments = async () => {
      dbQueried = true;
      return 0;
    };
    AuditLog.find = () => {
      dbQueried = true;
      return createAuditQueryStub([]);
    };

    const adminToken = signToken(usersById.get(String(adminId)));
    const invalidQueries = [
      'page=0',
      'page=-2',
      'page=abc',
      'page=1.5',
      'limit=0',
      'limit=101',
      'limit=ten',
      'sortBy=passwordHash',
      'sortBy=metadata',
      'sortOrder=random',
      'actor=invalid-object-id',
      'targetId=12345',
      'targetModel=SecretModel',
      'actorType=bot',
      'status=pending',
      'from=not-a-date',
      'to=2026-02-30',
      'from=2026-12-14T00:00:00.000Z&to=2026-12-01T00:00:00.000Z',
      'action[$ne]=LOGIN_SUCCESS',
      'unknownParam=value',
    ];

    for (const qs of invalidQueries) {
      const res = await fetch(`${baseUrl}/api/audit-logs?${qs}`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const body = await res.json();
      assert.equal(res.status, 400, `Expected 400 for query: ${qs}`);
      assert.equal(body.success, false);
    }

    assert.equal(dbQueried, false);
  });

  it('sanitizes nested metadata recursively, protects populated actor fields, and does not mutate original documents', async () => {
    const rawDoc = {
      _id: new mongoose.Types.ObjectId(),
      __v: 2,
      actor: {
        _id: adminId,
        name: 'Admin User',
        email: 'admin@example.com',
        passwordHash: '$2b$10$must-never-leak',
        role: 'admin',
      },
      actorType: 'user',
      action: 'SERVICE_UPDATED',
      targetModel: 'Service',
      targetId: new mongoose.Types.ObjectId(),
      status: 'success',
      ipAddress: '192.168.1.10',
      metadata: {
        updatedFields: ['description', 'environment'],
        password: 'plain-password-leak',
        nested: {
          environment: 'production',
          passwordHash: '$2b$10$nested-hash',
          jwtSecret: 'super-secret-jwt-value',
          apiKey: 'ak_live_12345',
          safeFlag: true,
        },
        items: [
          {
            label: 'keep-me',
            accessToken: 'eyJhbGciOiJIUzI1NiJ9.secret',
          },
          {
            privateKey: '-----BEGIN PRIVATE KEY-----',
            count: 3,
          },
        ],
      },
      createdAt: new Date('2026-12-14T02:00:00.000Z'),
    };

    const originalSnapshot = JSON.stringify(rawDoc);

    AuditLog.countDocuments = async () => 1;
    AuditLog.find = () => createAuditQueryStub([rawDoc]);

    const adminToken = signToken(usersById.get(String(adminId)));
    const res = await fetch(`${baseUrl}/api/audit-logs`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.equal(body.data.length, 1);

    const item = body.data[0];
    assert.deepEqual(item.actor, {
      id: String(adminId),
      name: 'Admin User',
      email: 'admin@example.com',
    });
    assert.equal('passwordHash' in item.actor, false);
    assert.deepEqual(item.metadata, {
      updatedFields: ['description', 'environment'],
      nested: {
        environment: 'production',
        safeFlag: true,
      },
      items: [{ label: 'keep-me' }, { count: 3 }],
    });

    const serializedResponse = JSON.stringify(body);
    for (const forbidden of [
      'must-never-leak',
      'plain-password-leak',
      'nested-hash',
      'super-secret-jwt-value',
      'ak_live_12345',
      'eyJhbGciOiJIUzI1NiJ9',
      'BEGIN PRIVATE KEY',
    ]) {
      assert.equal(serializedResponse.includes(forbidden), false);
    }

    // Confirm original document was never mutated
    assert.equal(JSON.stringify(rawDoc), originalSnapshot);

    // Direct serializer sanity check with null input
    assert.equal(serializeAuditLog(null), null);
  });

  it('rejects unsupported mutation methods on /api/audit-logs without creating or modifying records', async () => {
    let auditCreated = false;
    AuditLog.create = async () => {
      auditCreated = true;
      return {};
    };

    const adminToken = signToken(usersById.get(String(adminId)));
    const targetId = String(new mongoose.Types.ObjectId());

    const postRes = await fetch(`${baseUrl}/api/audit-logs`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ action: 'FAKE_EVENT', targetModel: 'System' }),
    });
    assert.equal(postRes.status, 404);

    for (const method of ['PUT', 'PATCH', 'DELETE']) {
      const res = await fetch(`${baseUrl}/api/audit-logs/${targetId}`, {
        method,
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body:
          method === 'DELETE'
            ? undefined
            : JSON.stringify({ action: 'TAMPERED' }),
      });
      assert.equal(res.status, 404);
    }

    assert.equal(auditCreated, false);
  });
});
