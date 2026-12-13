const { describe, it, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

const app = require('../server');
const User = require('../models/User');
const Service = require('../models/Service');
const Deployment = require('../models/Deployment');
const AuditLog = require('../models/AuditLog');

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

function restoreModelMethods() {
  User.findById = async (id) => usersById.get(String(id)) || null;
  Service.findOne = originalServiceFindOne;
  Service.create = originalServiceCreate;
  Service.find = originalServiceFind;
  Service.findById = originalServiceFindById;
  Service.countDocuments = originalServiceCountDocuments;
  Deployment.exists = originalDeploymentExists;
  AuditLog.create = originalAuditCreate;
}

describe('Phase 3 Services API (offline HTTP tests)', () => {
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
    Service.findOne = originalServiceFindOne;
    Service.create = originalServiceCreate;
    Service.find = originalServiceFind;
    Service.findById = originalServiceFindById;
    Service.countDocuments = originalServiceCountDocuments;
    Deployment.exists = originalDeploymentExists;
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

  it('requires authentication on service endpoints (401 without token)', async () => {
    const res = await fetch(`${baseUrl}/api/services`);
    assert.equal(res.status, 401);
  });

  it('Admin creates a service (with explicit active owner) and logs SERVICE_CREATED audit entry', async () => {
    const token = signToken(usersById.get(String(adminId)));
    const createdId = new mongoose.Types.ObjectId();
    const auditCalls = [];

    Service.findOne = async () => null;
    Service.create = async (payload) =>
      new Service({
        _id: createdId,
        ...payload,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    AuditLog.create = async (entry) => {
      auditCalls.push(entry);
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
  });

  it('Developer creates a service with owner automatically set to themselves and ignores client-supplied owner', async () => {
    const token = signToken(usersById.get(String(devOneId)));
    let persistedOwner = null;
    const auditCalls = [];

    Service.findOne = async () => null;
    Service.create = async (payload) => {
      persistedOwner = payload.owner;
      return new Service({
        _id: new mongoose.Types.ObjectId(),
        ...payload,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    };
    AuditLog.create = async (entry) => {
      auditCalls.push(entry);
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

    const doc = new Service({
      _id: svcId,
      name: 'payments-api',
      description: 'Old description',
      environment: 'staging',
      owner: devOneId,
      isActive: true,
    });
    doc.save = async () => doc;

    Service.findById = async () => doc;
    AuditLog.create = async (entry) => {
      auditCalls.push(entry);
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
      auditCalls.push(entry);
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

    const doc = new Service({
      _id: svcId,
      name: 'legacy-worker',
      environment: 'staging',
      owner: devOneId,
      isActive: true,
    });
    doc.save = async () => doc;

    Service.findById = async () => doc;
    AuditLog.create = async (entry) => {
      auditCalls.push(entry);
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
    Service.create = async (payload) =>
      new Service({
        _id: new mongoose.Types.ObjectId(),
        ...payload,
      });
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
      persistedOwner = payload.owner;
      return new Service({
        _id: new mongoose.Types.ObjectId(),
        ...payload,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    };
    AuditLog.create = async (entry) => {
      auditCalls.push(entry);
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
});
