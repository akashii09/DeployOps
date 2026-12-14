const { describe, it, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

const app = require('../server');
const User = require('../models/User');
const Service = require('../models/Service');
const Deployment = require('../models/Deployment');
const AuditLog = require('../models/AuditLog');
const {
  createService,
  updateService,
  deactivateService,
} = require('../services/serviceService');

const TEST_JWT_SECRET = 'phase3-services-test-jwt-secret';

const adminId = new mongoose.Types.ObjectId();
const devOneId = new mongoose.Types.ObjectId();
const devTwoId = new mongoose.Types.ObjectId();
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
    String(devOneId),
    new User({
      _id: devOneId,
      name: 'Dev One',
      email: 'dev1@example.com',
      passwordHash: '$2b$10$hash',
      role: 'developer',
      isActive: true,
    }),
  ],
  [
    String(devTwoId),
    new User({
      _id: devTwoId,
      name: 'Dev Two',
      email: 'dev2@example.com',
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
    { expiresIn: '30m' }
  );
}

let server;
let baseUrl;
let originalJwtSecret;

const originalUserFindById = User.findById;
const originalServiceFindOne = Service.findOne;
const originalServiceCreate = Service.create;
const originalServiceFind = Service.find;
const originalServiceFindById = Service.findById;
const originalServiceCountDocuments = Service.countDocuments;
const originalDeploymentExists = Deployment.exists;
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

function restoreModelMethods() {
  User.findById = async (id) => usersById.get(String(id)) || null;
  Service.findOne = originalServiceFindOne;
  Service.create = originalServiceCreate;
  Service.find = originalServiceFind;
  Service.findById = originalServiceFindById;
  Service.countDocuments = originalServiceCountDocuments;
  Deployment.exists = originalDeploymentExists;
  AuditLog.create = originalAuditCreate;
  mongoose.startSession = async () => createMockSession();
}

describe('Phase 3 Services API (offline HTTP tests)', () => {
  before(async () => {
    originalJwtSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = TEST_JWT_SECRET;
    mongoose.startSession = async () => createMockSession();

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
    Service.findOne = originalServiceFindOne;
    Service.create = originalServiceCreate;
    Service.find = originalServiceFind;
    Service.findById = originalServiceFindById;
    Service.countDocuments = originalServiceCountDocuments;
    Deployment.exists = originalDeploymentExists;
    AuditLog.create = originalAuditCreate;
    mongoose.startSession = originalMongooseStartSession;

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

  it('requires authentication on service endpoints (401 without token)', async () => {
    const res = await fetch(`${baseUrl}/api/services`);
    assert.equal(res.status, 401);
  });

  it('Admin creates a service (with explicit active owner) and logs SERVICE_CREATED audit entry', async () => {
    const token = signToken(usersById.get(String(adminId)));
    const createdId = new mongoose.Types.ObjectId();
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
    Service.findOne = async () => null;
    Service.create = async (payload, opts) => {
      const docPayload = unwrapCreateDoc(payload);
      seenSessions.push(opts?.session);
      const created = new Service({
        _id: createdId,
        ...docPayload,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      return Array.isArray(payload) ? [created] : created;
    };
    AuditLog.create = async (entry, opts) => {
      const normalized = unwrapCreateDoc(entry);
      seenSessions.push(opts?.session);
      auditCalls.push(normalized);
      return entry;
    };

    const res = await fetch(`${baseUrl}/api/services`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        name: 'billing-api',
        description: 'Handles invoices and webhooks',
        environment: 'production',
        repositoryUrl: 'https://github.com/deployops/billing-api',
        healthCheckUrl: 'https://billing.deployops.dev/health',
        owner: String(devOneId),
      }),
    });

    const body = await res.json();
    assert.equal(res.status, 201);
    assert.equal(body.success, true);
    assert.equal(body.data.name, 'billing-api');
    assert.equal(body.data.environment, 'production');
    assert.equal(body.data.isActive, true);
    assert.equal(body.data.owner, String(devOneId));
    assert.equal('__v' in body.data, false);

    assert.equal(auditCalls.length, 1);
    assert.equal(String(auditCalls[0].actor), String(adminId));
    assert.equal(auditCalls[0].actorType, 'user');
    assert.equal(auditCalls[0].action, 'SERVICE_CREATED');
    assert.equal(auditCalls[0].targetModel, 'Service');
    assert.equal(String(auditCalls[0].targetId), String(createdId));
    assert.equal(auditCalls[0].status, 'success');

    assert.equal(tracker.startCalls, 1);
    assert.equal(tracker.commitCalls, 1);
    assert.equal(tracker.abortCalls, 0);
    assert.equal(tracker.endCalls, 1);
    assert.equal(seenSessions.length, 2);
    assert.ok(seenSessions[0]);
    assert.ok(seenSessions.every((s) => s === tracker.sessions[0]));
  });

  it('Developer creates a service with owner automatically set to themselves and ignores client-supplied owner', async () => {
    const token = signToken(usersById.get(String(devOneId)));
    let persistedOwner = null;
    const auditCalls = [];

    Service.findOne = async () => null;
    Service.create = async (payload) => {
      const docPayload = unwrapCreateDoc(payload);
      persistedOwner = docPayload.owner;
      const created = new Service({
        _id: new mongoose.Types.ObjectId(),
        ...docPayload,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      return Array.isArray(payload) ? [created] : created;
    };
    AuditLog.create = async (entry) => {
      auditCalls.push(unwrapCreateDoc(entry));
      return entry;
    };

    const res = await fetch(`${baseUrl}/api/services`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        name: 'auth-api',
        environment: 'staging',
        owner: String(adminId),
      }),
    });

    const body = await res.json();
    assert.equal(res.status, 201);
    assert.equal(String(persistedOwner), String(devOneId));
    assert.equal(body.data.owner, String(devOneId));
    assert.equal(auditCalls.length, 1);
  });

  it('rejects arbitrary unsupported fields on POST /api/services with 400', async () => {
    const token = signToken(usersById.get(String(adminId)));
    const res = await fetch(`${baseUrl}/api/services`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        name: 'orders-api',
        environment: 'development',
        unexpectedField: 'hack',
      }),
    });

    const body = await res.json();
    assert.equal(res.status, 400);
    assert.equal(body.success, false);
  });

  it('Viewer receives 403 on create, update, and deactivate, but can list and view services', async () => {
    const viewerToken = signToken(usersById.get(String(viewerId)));
    const svcId = new mongoose.Types.ObjectId();

    const createRes = await fetch(`${baseUrl}/api/services`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${viewerToken}`,
      },
      body: JSON.stringify({
        name: 'viewer-attempt',
        environment: 'development',
      }),
    });
    assert.equal(createRes.status, 403);

    const updateRes = await fetch(`${baseUrl}/api/services/${svcId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${viewerToken}`,
      },
      body: JSON.stringify({ description: 'blocked' }),
    });
    assert.equal(updateRes.status, 403);

    const deactivateRes = await fetch(
      `${baseUrl}/api/services/${svcId}/deactivate`,
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${viewerToken}` },
      }
    );
    assert.equal(deactivateRes.status, 403);

    Service.countDocuments = async () => 1;
    Service.find = () => ({
      sort: () => ({
        skip: () => ({
          limit: async () => [
            new Service({
              _id: svcId,
              name: 'public-docs',
              environment: 'production',
              owner: devOneId,
              isActive: true,
            }),
          ],
        }),
      }),
    });
    Service.findById = async () =>
      new Service({
        _id: svcId,
        name: 'public-docs',
        environment: 'production',
        owner: devOneId,
        isActive: true,
      });

    const listRes = await fetch(`${baseUrl}/api/services`, {
      headers: { Authorization: `Bearer ${viewerToken}` },
    });
    assert.equal(listRes.status, 200);

    const detailRes = await fetch(`${baseUrl}/api/services/${svcId}`, {
      headers: { Authorization: `Bearer ${viewerToken}` },
    });
    assert.equal(detailRes.status, 200);
  });

  it('Developer can update their own service and records SERVICE_UPDATED audit log', async () => {
    const token = signToken(usersById.get(String(devOneId)));
    const svcId = new mongoose.Types.ObjectId();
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

    const doc = new Service({
      _id: svcId,
      name: 'payments-api',
      description: 'Old description',
      environment: 'staging',
      owner: devOneId,
      isActive: true,
    });
    doc.save = async (opts) => {
      seenSessions.push(opts?.session);
      return doc;
    };

    Service.findById = async () => doc;
    AuditLog.create = async (entry, opts) => {
      const normalized = unwrapCreateDoc(entry);
      seenSessions.push(opts?.session);
      auditCalls.push(normalized);
      return entry;
    };

    const res = await fetch(`${baseUrl}/api/services/${svcId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        description: 'Updated payments service description',
      }),
    });

    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(body.data.description, 'Updated payments service description');
    assert.equal(auditCalls.length, 1);
    assert.equal(auditCalls[0].action, 'SERVICE_UPDATED');
    assert.deepEqual(auditCalls[0].metadata.updatedFields, ['description']);
    assert.equal(tracker.startCalls, 1);
    assert.equal(tracker.commitCalls, 1);
    assert.equal(tracker.abortCalls, 0);
    assert.equal(tracker.endCalls, 1);
    assert.equal(seenSessions.length, 2);
    assert.ok(seenSessions[0]);
    assert.ok(seenSessions.every((s) => s === tracker.sessions[0]));
  });

  it('Developer cannot update another Developer service or modify owner', async () => {
    const devTwoToken = signToken(usersById.get(String(devTwoId)));
    const devOneToken = signToken(usersById.get(String(devOneId)));
    const svcId = new mongoose.Types.ObjectId();

    Service.findById = async () =>
      new Service({
        _id: svcId,
        name: 'owned-by-dev-one',
        environment: 'staging',
        owner: devOneId,
        isActive: true,
      });

    const otherDevRes = await fetch(`${baseUrl}/api/services/${svcId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${devTwoToken}`,
      },
      body: JSON.stringify({ description: 'Unauthorized edit' }),
    });
    assert.equal(otherDevRes.status, 403);

    const changeOwnerRes = await fetch(`${baseUrl}/api/services/${svcId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${devOneToken}`,
      },
      body: JSON.stringify({ owner: String(devTwoId) }),
    });
    assert.equal(changeOwnerRes.status, 403);
  });

  it('Admin can update any service including changing ownership to an active user', async () => {
    const adminToken = signToken(usersById.get(String(adminId)));
    const svcId = new mongoose.Types.ObjectId();
    const auditCalls = [];

    const doc = new Service({
      _id: svcId,
      name: 'notifications-api',
      environment: 'production',
      owner: devOneId,
      isActive: true,
    });
    doc.save = async () => doc;

    Service.findById = async () => doc;
    AuditLog.create = async (entry) => {
      auditCalls.push(unwrapCreateDoc(entry));
      return entry;
    };

    const res = await fetch(`${baseUrl}/api/services/${svcId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        owner: String(devTwoId),
        description: 'Reassigned to Dev Two',
      }),
    });

    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(body.data.owner, String(devTwoId));
    assert.equal(body.data.description, 'Reassigned to Dev Two');
    assert.equal(auditCalls.length, 1);
    assert.equal(auditCalls[0].action, 'SERVICE_UPDATED');
  });

  it('returns 409 for duplicate name + environment on create and update', async () => {
    const adminToken = signToken(usersById.get(String(adminId)));

    Service.findOne = async () => ({
      _id: new mongoose.Types.ObjectId(),
      name: 'auth-api',
      environment: 'production',
    });

    const createDupRes = await fetch(`${baseUrl}/api/services`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        name: 'auth-api',
        environment: 'production',
      }),
    });
    assert.equal(createDupRes.status, 409);

    const targetId = new mongoose.Types.ObjectId();
    Deployment.exists = async () => null;
    Service.findById = async () =>
      new Service({
        _id: targetId,
        name: 'auth-api',
        environment: 'staging',
        owner: adminId,
        isActive: true,
      });

    const updateDupRes = await fetch(`${baseUrl}/api/services/${targetId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ environment: 'production' }),
    });
    assert.equal(updateDupRes.status, 409);
  });

  it('returns 400 for invalid ObjectId and 404 for missing service', async () => {
    const token = signToken(usersById.get(String(adminId)));

    const invalidGet = await fetch(`${baseUrl}/api/services/not-an-object-id`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(invalidGet.status, 400);

    const invalidPatch = await fetch(`${baseUrl}/api/services/12345`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ description: 'test' }),
    });
    assert.equal(invalidPatch.status, 400);

    const missingId = new mongoose.Types.ObjectId();
    Service.findById = async () => null;

    const missingGet = await fetch(`${baseUrl}/api/services/${missingId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(missingGet.status, 404);

    const missingDeactivate = await fetch(
      `${baseUrl}/api/services/${missingId}/deactivate`,
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}` },
      }
    );
    assert.equal(missingDeactivate.status, 404);
  });

  it('supports pagination, search, filters, and sorting on GET /api/services', async () => {
    const token = signToken(usersById.get(String(viewerId)));
    let capturedFilter = null;
    let capturedSort = null;
    let capturedSkip = null;
    let capturedLimit = null;

    Service.countDocuments = async (filter) => {
      capturedFilter = filter;
      return 25;
    };
    Service.find = () => ({
      sort: (sort) => {
        capturedSort = sort;
        return {
          skip: (skip) => {
            capturedSkip = skip;
            return {
              limit: async (limit) => {
                capturedLimit = limit;
                return [
                  new Service({
                    _id: new mongoose.Types.ObjectId(),
                    name: 'gateway-api',
                    description: 'Edge API gateway',
                    environment: 'production',
                    isActive: true,
                    owner: devOneId,
                  }),
                ];
              },
            };
          },
        };
      },
    });

    const res = await fetch(
      `${baseUrl}/api/services?page=2&limit=5&search=gateway&environment=production&isActive=true&sortBy=name&sortOrder=asc`,
      {
        headers: { Authorization: `Bearer ${token}` },
      }
    );

    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(body.success, true);
    assert.equal(body.data.length, 1);
    assert.deepEqual(body.pagination, {
      total: 25,
      page: 2,
      limit: 5,
      pages: 5,
    });
    assert.equal(capturedFilter.environment, 'production');
    assert.equal(capturedFilter.isActive, true);
    assert.ok(Array.isArray(capturedFilter.$or));
    assert.deepEqual(capturedSort, { name: 1 });
    assert.equal(capturedSkip, 5);
    assert.equal(capturedLimit, 5);
  });

  it('soft-deactivates a service (isActive = false), logs SERVICE_DEACTIVATED, and rejects already inactive services', async () => {
    const devToken = signToken(usersById.get(String(devOneId)));
    const svcId = new mongoose.Types.ObjectId();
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

    const doc = new Service({
      _id: svcId,
      name: 'legacy-worker',
      environment: 'staging',
      owner: devOneId,
      isActive: true,
    });
    doc.save = async (opts) => {
      seenSessions.push(opts?.session);
      return doc;
    };

    Service.findById = async () => doc;
    AuditLog.create = async (entry, opts) => {
      const normalized = unwrapCreateDoc(entry);
      seenSessions.push(opts?.session);
      auditCalls.push(normalized);
      return entry;
    };

    const firstRes = await fetch(
      `${baseUrl}/api/services/${svcId}/deactivate`,
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${devToken}` },
      }
    );
    const firstBody = await firstRes.json();

    assert.equal(firstRes.status, 200);
    assert.equal(firstBody.data.isActive, false);
    assert.equal(doc.isActive, false);
    assert.equal(auditCalls.length, 1);
    assert.equal(auditCalls[0].action, 'SERVICE_DEACTIVATED');
    assert.equal(auditCalls[0].targetModel, 'Service');
    assert.equal(tracker.startCalls, 1);
    assert.equal(tracker.commitCalls, 1);
    assert.equal(tracker.abortCalls, 0);
    assert.equal(tracker.endCalls, 1);
    assert.equal(seenSessions.length, 2);
    assert.ok(seenSessions[0]);
    assert.ok(seenSessions.every((s) => s === tracker.sessions[0]));

    const secondRes = await fetch(
      `${baseUrl}/api/services/${svcId}/deactivate`,
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${devToken}` },
      }
    );
    assert.equal(secondRes.status, 409);
  });

  it('propagates audit log failures instead of silently swallowing them', async () => {
    const adminToken = signToken(usersById.get(String(adminId)));

    Service.findOne = async () => null;
    Service.create = async (payload) => {
      const docPayload = unwrapCreateDoc(payload);
      const created = new Service({
        _id: new mongoose.Types.ObjectId(),
        ...docPayload,
      });
      return Array.isArray(payload) ? [created] : created;
    };
    AuditLog.create = async () => {
      throw new Error('Audit write failed');
    };

    const res = await fetch(`${baseUrl}/api/services`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        name: 'audit-fail-test',
        environment: 'development',
      }),
    });

    assert.equal(res.status, 500);
  });

  it('Admin creates a service without supplying owner and defaults owner to authenticated Admin', async () => {
    const token = signToken(usersById.get(String(adminId)));
    let persistedOwner = null;
    const auditCalls = [];

    Service.findOne = async () => null;
    Service.create = async (payload) => {
      const docPayload = unwrapCreateDoc(payload);
      persistedOwner = docPayload.owner;
      const created = new Service({
        _id: new mongoose.Types.ObjectId(),
        ...docPayload,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      return Array.isArray(payload) ? [created] : created;
    };
    AuditLog.create = async (entry) => {
      auditCalls.push(unwrapCreateDoc(entry));
      return entry;
    };

    const res = await fetch(`${baseUrl}/api/services`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        name: 'admin-default-owner-api',
        environment: 'production',
      }),
    });

    const body = await res.json();
    assert.equal(res.status, 201);
    assert.equal(body.success, true);
    assert.equal(String(persistedOwner), String(adminId));
    assert.equal(body.data.owner, String(adminId));
    assert.equal(auditCalls.length, 1);
  });

  it('Admin creates a service with a non-existent owner and receives 404 without creating a service', async () => {
    const token = signToken(usersById.get(String(adminId)));
    const missingOwnerId = new mongoose.Types.ObjectId();
    let serviceCreated = false;

    Service.create = async () => {
      serviceCreated = true;
      return {};
    };

    const res = await fetch(`${baseUrl}/api/services`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        name: 'missing-owner-api',
        environment: 'staging',
        owner: String(missingOwnerId),
      }),
    });

    const body = await res.json();
    assert.equal(res.status, 404);
    assert.equal(body.success, false);
    assert.equal(serviceCreated, false);
  });

  it('Admin creates a service with an inactive owner and receives 400 without creating a service', async () => {
    const token = signToken(usersById.get(String(adminId)));
    const inactiveOwnerId = new mongoose.Types.ObjectId();
    let serviceCreated = false;

    User.findById = async (id) => {
      if (String(id) === String(inactiveOwnerId)) {
        return new User({
          _id: inactiveOwnerId,
          name: 'Inactive User',
          email: 'inactive-owner@example.com',
          passwordHash: '$2b$10$hash',
          role: 'developer',
          isActive: false,
        });
      }
      return usersById.get(String(id)) || null;
    };

    Service.create = async () => {
      serviceCreated = true;
      return {};
    };

    const res = await fetch(`${baseUrl}/api/services`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        name: 'inactive-owner-api',
        environment: 'staging',
        owner: String(inactiveOwnerId),
      }),
    });

    const body = await res.json();
    assert.equal(res.status, 400);
    assert.equal(body.success, false);
    assert.equal(serviceCreated, false);
  });

  it('escapes regex metacharacters in the search query so they match literally', async () => {
    const token = signToken(usersById.get(String(viewerId)));
    let capturedFilter = null;

    Service.countDocuments = async (filter) => {
      capturedFilter = filter;
      return 0;
    };
    Service.find = () => ({
      sort: () => ({
        skip: () => ({
          limit: async () => [],
        }),
      }),
    });

    const rawSearch = 'auth.*(v1)+?';
    const res = await fetch(
      `${baseUrl}/api/services?search=${encodeURIComponent(rawSearch)}`,
      {
        headers: { Authorization: `Bearer ${token}` },
      }
    );

    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(body.success, true);

    const expectedEscaped = 'auth\\.\\*\\(v1\\)\\+\\?';
    assert.deepEqual(capturedFilter.$or, [
      { name: { $regex: expectedEscaped, $options: 'i' } },
      { description: { $regex: expectedEscaped, $options: 'i' } },
    ]);

    const compiledRegex = new RegExp(capturedFilter.$or[0].name.$regex, 'i');
    assert.equal(compiledRegex.test('auth.*(v1)+?'), true);
    assert.equal(compiledRegex.test('authXXv1'), false);
  });

  it('rejects changing service environment with 409 when deployments exist, and permits it when none exist', async () => {
    const adminToken = signToken(usersById.get(String(adminId)));
    const svcId = new mongoose.Types.ObjectId();
    let savedCount = 0;

    const doc = new Service({
      _id: svcId,
      name: 'checkout-api',
      environment: 'staging',
      owner: adminId,
      isActive: true,
    });
    doc.save = async () => {
      savedCount += 1;
      return doc;
    };

    Service.findById = async () => doc;
    Service.findOne = async () => null;
    AuditLog.create = async (entry) => entry;

    // 1. Existing deployment blocks environment change with 409
    Deployment.exists = async () => ({ _id: new mongoose.Types.ObjectId() });
    const blockedRes = await fetch(`${baseUrl}/api/services/${svcId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ environment: 'production' }),
    });
    assert.equal(blockedRes.status, 409);
    assert.equal(savedCount, 0);
    assert.equal(doc.environment, 'staging');

    // 2. Non-environment update still succeeds even when deployments exist
    const descRes = await fetch(`${baseUrl}/api/services/${svcId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ description: 'Updated while deployments exist' }),
    });
    assert.equal(descRes.status, 200);
    assert.equal(savedCount, 1);

    // 3. No deployments -> environment change succeeds with 200
    Deployment.exists = async () => null;
    const allowedRes = await fetch(`${baseUrl}/api/services/${svcId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ environment: 'production' }),
    });
    const allowedBody = await allowedRes.json();
    assert.equal(allowedRes.status, 200);
    assert.equal(allowedBody.data.environment, 'production');
    assert.equal(savedCount, 2);
  });

  it('rejects assigning a Viewer as service owner on POST and PATCH with 400', async () => {
    const adminToken = signToken(usersById.get(String(adminId)));
    const svcId = new mongoose.Types.ObjectId();
    let created = false;
    let saved = false;

    Service.create = async () => {
      created = true;
      return {};
    };

    const postRes = await fetch(`${baseUrl}/api/services`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        name: 'viewer-owner-attempt',
        environment: 'development',
        owner: String(viewerId),
      }),
    });
    assert.equal(postRes.status, 400);
    assert.equal(created, false);

    const doc = new Service({
      _id: svcId,
      name: 'existing-service',
      environment: 'staging',
      owner: devOneId,
      isActive: true,
    });
    doc.save = async () => {
      saved = true;
      return doc;
    };
    Service.findById = async () => doc;

    const patchRes = await fetch(`${baseUrl}/api/services/${svcId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ owner: String(viewerId) }),
    });
    assert.equal(patchRes.status, 400);
    assert.equal(saved, false);
  });

  it('Developer cannot deactivate another Developer service (403, no mutation or audit log)', async () => {
    const devTwoToken = signToken(usersById.get(String(devTwoId)));
    const svcId = new mongoose.Types.ObjectId();
    let saved = false;
    const auditCalls = [];

    const doc = new Service({
      _id: svcId,
      name: 'dev-one-active-svc',
      environment: 'production',
      owner: devOneId,
      isActive: true,
    });
    doc.save = async () => {
      saved = true;
      return doc;
    };

    Service.findById = async () => doc;
    AuditLog.create = async (entry) => {
      auditCalls.push(entry);
      return entry;
    };

    const res = await fetch(`${baseUrl}/api/services/${svcId}/deactivate`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${devTwoToken}` },
    });
    const body = await res.json();

    assert.equal(res.status, 403);
    assert.equal(body.success, false);
    assert.equal(doc.isActive, true);
    assert.equal(saved, false);
    assert.equal(auditCalls.length, 0);
  });

  it('aborts createService on audit failure, rolls back persisted state, returns 500, and allows retry', async () => {
    const adminToken = signToken(usersById.get(String(adminId)));
    const tracker = {
      sessions: [],
      startCalls: 0,
      commitCalls: 0,
      abortCalls: 0,
      endCalls: 0,
    };
    const seenSessions = [];

    // In-memory staged vs. committed simulation for transactional rollback verification.
    const committedServices = new Map();
    let stagedServices = [];
    const committedAudits = [];

    mongoose.startSession = async () => {
      const session = createMockSession(tracker);
      const origCommit = session.commitTransaction.bind(session);
      const origAbort = session.abortTransaction.bind(session);
      session.commitTransaction = async () => {
        for (const svc of stagedServices) {
          committedServices.set(`${svc.name}:${svc.environment}`, svc);
        }
        stagedServices = [];
        await origCommit();
      };
      session.abortTransaction = async () => {
        stagedServices = [];
        await origAbort();
      };
      return session;
    };

    Service.findOne = async ({ name, environment }) =>
      committedServices.get(`${name}:${environment}`) || null;
    Service.create = async (payload, opts) => {
      const docPayload = unwrapCreateDoc(payload);
      seenSessions.push(opts?.session);
      const created = new Service({
        _id: new mongoose.Types.ObjectId(),
        ...docPayload,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      stagedServices.push(created);
      return Array.isArray(payload) ? [created] : created;
    };
    AuditLog.create = async (_entry, opts) => {
      seenSessions.push(opts?.session);
      throw new Error('Sensitive internal SERVICE_CREATED DB error');
    };

    const failRes = await fetch(`${baseUrl}/api/services`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        name: 'rollback-billing-api',
        description: 'Transactional create rollback test',
        environment: 'production',
        owner: String(devOneId),
      }),
    });
    const failBody = await failRes.json();

    assert.equal(failRes.status, 500);
    assert.equal(failBody.success, false);
    assert.equal(failBody.message, 'Internal server error');
    assert.equal(
      JSON.stringify(failBody).includes('Sensitive internal SERVICE_CREATED DB error'),
      false
    );
    assert.equal(committedServices.size, 0);
    assert.equal(stagedServices.length, 0);
    assert.equal(tracker.startCalls, 1);
    assert.equal(tracker.commitCalls, 0);
    assert.equal(tracker.abortCalls, 1);
    assert.equal(tracker.endCalls, 1);
    assert.equal(seenSessions.length, 2);
    assert.ok(seenSessions[0]);
    assert.ok(seenSessions.every((s) => s === tracker.sessions[0]));

    // Retry with identical name + environment succeeds instead of failing with 409.
    AuditLog.create = async (entry, opts) => {
      const normalized = unwrapCreateDoc(entry);
      committedAudits.push({ entry: normalized, session: opts?.session });
      return entry;
    };

    const retryRes = await fetch(`${baseUrl}/api/services`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        name: 'rollback-billing-api',
        description: 'Transactional create rollback test',
        environment: 'production',
        owner: String(devOneId),
      }),
    });
    const retryBody = await retryRes.json();

    assert.equal(retryRes.status, 201);
    assert.equal(retryBody.data.name, 'rollback-billing-api');
    assert.equal(committedServices.size, 1);
    assert.equal(committedAudits.length, 1);
    assert.equal(committedAudits[0].entry.action, 'SERVICE_CREATED');
    assert.equal(committedAudits[0].session, tracker.sessions[1]);
    assert.equal(tracker.commitCalls, 1);
    assert.equal(tracker.abortCalls, 1);
    assert.equal(tracker.endCalls, 2);
  });

  it('aborts updateService on audit failure, preserves original fields/ownership, and returns sanitized 500', async () => {
    const adminToken = signToken(usersById.get(String(adminId)));
    const svcId = new mongoose.Types.ObjectId();
    const tracker = {
      sessions: [],
      startCalls: 0,
      commitCalls: 0,
      abortCalls: 0,
      endCalls: 0,
    };
    const seenSessions = [];

    // In-memory staged vs. committed simulation for transactional rollback verification.
    let committedDoc = new Service({
      _id: svcId,
      name: 'core-orders-api',
      description: 'Original committed description',
      environment: 'staging',
      owner: devOneId,
      isActive: true,
    });
    let stagedDoc = null;

    mongoose.startSession = async () => {
      const session = createMockSession(tracker);
      const origCommit = session.commitTransaction.bind(session);
      const origAbort = session.abortTransaction.bind(session);
      session.commitTransaction = async () => {
        if (stagedDoc) {
          committedDoc = stagedDoc;
          stagedDoc = null;
        }
        await origCommit();
      };
      session.abortTransaction = async () => {
        stagedDoc = null;
        await origAbort();
      };
      return session;
    };

    Service.findOne = async () => null;
    Service.findById = async () => {
      const workingCopy = new Service(committedDoc.toObject());
      workingCopy.save = async (opts) => {
        seenSessions.push(opts?.session);
        stagedDoc = new Service(workingCopy.toObject());
        return workingCopy;
      };
      return workingCopy;
    };
    AuditLog.create = async (_entry, opts) => {
      seenSessions.push(opts?.session);
      throw new Error('Sensitive internal SERVICE_UPDATED DB error');
    };

    const failRes = await fetch(`${baseUrl}/api/services/${svcId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        name: 'renamed-orders-api',
        description: 'Unsaved failed update',
        owner: String(devTwoId),
      }),
    });
    const failBody = await failRes.json();

    assert.equal(failRes.status, 500);
    assert.equal(failBody.success, false);
    assert.equal(failBody.message, 'Internal server error');
    assert.equal(
      JSON.stringify(failBody).includes('Sensitive internal SERVICE_UPDATED DB error'),
      false
    );
    assert.equal(committedDoc.name, 'core-orders-api');
    assert.equal(committedDoc.description, 'Original committed description');
    assert.equal(String(committedDoc.owner), String(devOneId));
    assert.equal(stagedDoc, null);
    assert.equal(tracker.startCalls, 1);
    assert.equal(tracker.commitCalls, 0);
    assert.equal(tracker.abortCalls, 1);
    assert.equal(tracker.endCalls, 1);
    assert.equal(seenSessions.length, 2);
    assert.ok(seenSessions[0]);
    assert.ok(seenSessions.every((s) => s === tracker.sessions[0]));

    // Subsequent update commits cleanly once audit logging succeeds.
    const auditCalls = [];
    AuditLog.create = async (entry, opts) => {
      const normalized = unwrapCreateDoc(entry);
      auditCalls.push({ entry: normalized, session: opts?.session });
      return entry;
    };

    const okRes = await fetch(`${baseUrl}/api/services/${svcId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        description: 'Committed description',
        owner: String(devTwoId),
      }),
    });
    const okBody = await okRes.json();

    assert.equal(okRes.status, 200);
    assert.equal(okBody.data.description, 'Committed description');
    assert.equal(committedDoc.description, 'Committed description');
    assert.equal(String(committedDoc.owner), String(devTwoId));
    assert.equal(auditCalls.length, 1);
    assert.equal(auditCalls[0].entry.action, 'SERVICE_UPDATED');
    assert.equal(auditCalls[0].session, tracker.sessions[1]);
    assert.equal(tracker.commitCalls, 1);
    assert.equal(tracker.abortCalls, 1);
    assert.equal(tracker.endCalls, 2);
  });

  it('aborts deactivateService on audit failure, leaves Service active, returns sanitized 500, and allows retry', async () => {
    const devOneToken = signToken(usersById.get(String(devOneId)));
    const svcId = new mongoose.Types.ObjectId();
    const tracker = {
      sessions: [],
      startCalls: 0,
      commitCalls: 0,
      abortCalls: 0,
      endCalls: 0,
    };
    const seenSessions = [];

    // In-memory staged vs. committed simulation for transactional rollback verification.
    let committedDoc = new Service({
      _id: svcId,
      name: 'deactivate-rollback-svc',
      environment: 'production',
      owner: devOneId,
      isActive: true,
    });
    let stagedDoc = null;

    mongoose.startSession = async () => {
      const session = createMockSession(tracker);
      const origCommit = session.commitTransaction.bind(session);
      const origAbort = session.abortTransaction.bind(session);
      session.commitTransaction = async () => {
        if (stagedDoc) {
          committedDoc = stagedDoc;
          stagedDoc = null;
        }
        await origCommit();
      };
      session.abortTransaction = async () => {
        stagedDoc = null;
        await origAbort();
      };
      return session;
    };

    Service.findById = async () => {
      const workingCopy = new Service(committedDoc.toObject());
      workingCopy.save = async (opts) => {
        seenSessions.push(opts?.session);
        stagedDoc = new Service(workingCopy.toObject());
        return workingCopy;
      };
      return workingCopy;
    };
    AuditLog.create = async (_entry, opts) => {
      seenSessions.push(opts?.session);
      throw new Error('Sensitive internal SERVICE_DEACTIVATED DB error');
    };

    const failRes = await fetch(`${baseUrl}/api/services/${svcId}/deactivate`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${devOneToken}` },
    });
    const failBody = await failRes.json();

    assert.equal(failRes.status, 500);
    assert.equal(failBody.success, false);
    assert.equal(failBody.message, 'Internal server error');
    assert.equal(
      JSON.stringify(failBody).includes('Sensitive internal SERVICE_DEACTIVATED DB error'),
      false
    );
    assert.equal(committedDoc.isActive, true);
    assert.equal(stagedDoc, null);
    assert.equal(tracker.startCalls, 1);
    assert.equal(tracker.commitCalls, 0);
    assert.equal(tracker.abortCalls, 1);
    assert.equal(tracker.endCalls, 1);
    assert.equal(seenSessions.length, 2);
    assert.ok(seenSessions[0]);
    assert.ok(seenSessions.every((s) => s === tracker.sessions[0]));

    // Retry deactivation succeeds cleanly instead of failing with 409.
    const auditCalls = [];
    AuditLog.create = async (entry, opts) => {
      const normalized = unwrapCreateDoc(entry);
      auditCalls.push({ entry: normalized, session: opts?.session });
      return entry;
    };

    const retryRes = await fetch(`${baseUrl}/api/services/${svcId}/deactivate`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${devOneToken}` },
    });
    const retryBody = await retryRes.json();

    assert.equal(retryRes.status, 200);
    assert.equal(retryBody.data.isActive, false);
    assert.equal(committedDoc.isActive, false);
    assert.equal(auditCalls.length, 1);
    assert.equal(auditCalls[0].entry.action, 'SERVICE_DEACTIVATED');
    assert.equal(auditCalls[0].session, tracker.sessions[1]);
    assert.equal(tracker.commitCalls, 1);
    assert.equal(tracker.abortCalls, 1);
    assert.equal(tracker.endCalls, 2);
  });

  it('reuses caller transaction session across createService, updateService, and deactivateService without nested transactions', async () => {
    const svcId = new mongoose.Types.ObjectId();
    const outerTracker = {
      sessions: [],
      startCalls: 0,
      commitCalls: 0,
      abortCalls: 0,
      endCalls: 0,
    };
    const outerSession = createMockSession(outerTracker);
    let startSessionCalled = false;

    mongoose.startSession = async () => {
      startSessionCalled = true;
      return createMockSession();
    };

    const serviceDoc = new Service({
      _id: svcId,
      name: 'outer-session-svc',
      description: 'Initial',
      environment: 'staging',
      owner: adminId,
      isActive: true,
    });

    const createSessions = [];
    Service.findOne = async () => null;
    Service.create = async (payload, opts) => {
      createSessions.push(opts?.session);
      return [serviceDoc];
    };
    AuditLog.create = async (entry, opts) => {
      createSessions.push(opts?.session);
      return entry;
    };

    const created = await createService({
      data: { name: 'outer-session-svc', environment: 'staging' },
      currentUser: usersById.get(String(adminId)),
      ipAddress: '127.0.0.1',
      session: outerSession,
    });
    assert.equal(created.name, 'outer-session-svc');
    assert.equal(createSessions.length, 2);
    assert.ok(createSessions.every((s) => s === outerSession));

    const updateSessions = [];
    serviceDoc.save = async (opts) => {
      updateSessions.push(opts?.session);
      return serviceDoc;
    };
    Service.findById = async () => serviceDoc;
    AuditLog.create = async (entry, opts) => {
      updateSessions.push(opts?.session);
      return entry;
    };

    const updated = await updateService({
      id: String(svcId),
      data: { description: 'Updated with outer session' },
      currentUser: usersById.get(String(adminId)),
      ipAddress: '127.0.0.1',
      session: outerSession,
    });
    assert.equal(updated.description, 'Updated with outer session');
    assert.equal(updateSessions.length, 2);
    assert.ok(updateSessions.every((s) => s === outerSession));

    const deactivateSessions = [];
    serviceDoc.save = async (opts) => {
      deactivateSessions.push(opts?.session);
      return serviceDoc;
    };
    AuditLog.create = async (entry, opts) => {
      deactivateSessions.push(opts?.session);
      return entry;
    };

    const deactivated = await deactivateService({
      id: String(svcId),
      currentUser: usersById.get(String(adminId)),
      ipAddress: '127.0.0.1',
      session: outerSession,
    });
    assert.equal(deactivated.isActive, false);
    assert.equal(deactivateSessions.length, 2);
    assert.ok(deactivateSessions.every((s) => s === outerSession));

    assert.equal(startSessionCalled, false);
    assert.equal(outerTracker.startCalls, 0);
    assert.equal(outerTracker.commitCalls, 0);
    assert.equal(outerTracker.abortCalls, 0);
    assert.equal(outerTracker.endCalls, 0);
  });
});
