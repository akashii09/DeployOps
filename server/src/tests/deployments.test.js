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
  createDeployment,
  updateDeploymentStatus,
} = require('../services/deploymentService');

const TEST_JWT_SECRET = 'phase4-deployments-test-jwt-secret';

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
const originalServiceFind = Service.find;
const originalServiceFindById = Service.findById;
const originalDeploymentCreate = Deployment.create;
const originalDeploymentFind = Deployment.find;
const originalDeploymentFindById = Deployment.findById;
const originalDeploymentFindOneAndUpdate = Deployment.findOneAndUpdate;
const originalDeploymentCountDocuments = Deployment.countDocuments;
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

function attachAtomicDeploymentStatusMock(doc, capturedCalls = []) {
  Deployment.findOneAndUpdate = async (filter, update, options) => {
    capturedCalls.push({ filter, update, options });
    if (
      String(filter?._id) !== String(doc._id) ||
      doc.status !== filter?.status
    ) {
      return null;
    }

    const setFields = update?.$set || {};
    Object.assign(doc, setFields);
    return new Deployment(doc.toObject());
  };
}

function restoreModelMethods() {
  User.findById = async (id) => usersById.get(String(id)) || null;
  Service.find = originalServiceFind;
  Service.findById = originalServiceFindById;
  Deployment.create = originalDeploymentCreate;
  Deployment.find = originalDeploymentFind;
  Deployment.findById = originalDeploymentFindById;
  Deployment.findOneAndUpdate = originalDeploymentFindOneAndUpdate;
  Deployment.countDocuments = originalDeploymentCountDocuments;
  AuditLog.create = originalAuditCreate;
  mongoose.startSession = async () => createMockSession();
}

describe('Phase 4 Deployments API (offline HTTP tests)', () => {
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
    Service.find = originalServiceFind;
    Service.findById = originalServiceFindById;
    Deployment.create = originalDeploymentCreate;
    Deployment.find = originalDeploymentFind;
    Deployment.findById = originalDeploymentFindById;
    Deployment.findOneAndUpdate = originalDeploymentFindOneAndUpdate;
    Deployment.countDocuments = originalDeploymentCountDocuments;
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

  it('requires authentication on deployment endpoints (401 without token)', async () => {
    const res = await fetch(`${baseUrl}/api/deployments`);
    assert.equal(res.status, 401);
  });

  it('Admin creates a deployment, forces server fields, and logs DEPLOYMENT_CREATED', async () => {
    const token = signToken(usersById.get(String(adminId)));
    const serviceId = new mongoose.Types.ObjectId();
    const deploymentId = new mongoose.Types.ObjectId();
    const auditCalls = [];
    const seenSessions = [];
    let persistedPayload = null;
    const tracker = {
      sessions: [],
      startCalls: 0,
      commitCalls: 0,
      abortCalls: 0,
      endCalls: 0,
    };

    mongoose.startSession = async () => createMockSession(tracker);
    Service.findById = async (id) =>
      String(id) === String(serviceId)
        ? new Service({
            _id: serviceId,
            name: 'billing-api',
            environment: 'production',
            isActive: true,
            owner: devOneId,
          })
        : null;

    Deployment.create = async (payload, opts) => {
      const docPayload = unwrapCreateDoc(payload);
      persistedPayload = docPayload;
      seenSessions.push(opts?.session);
      const created = new Deployment({
        _id: deploymentId,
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

    const res = await fetch(`${baseUrl}/api/deployments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        service: String(serviceId),
        version: 'v2.1.0',
        commitSha: 'ABCDEF1234',
        branch: 'release/2.1',
        releaseNotes: 'Production rollout',
        // Attempted client overrides that must be ignored:
        environment: 'development',
        initiatedBy: String(devTwoId),
        status: 'successful',
      }),
    });

    const body = await res.json();
    assert.equal(res.status, 201);
    assert.equal(body.success, true);
    assert.equal(body.data.service, String(serviceId));
    assert.equal(body.data.environment, 'production');
    assert.equal(body.data.initiatedBy, String(adminId));
    assert.equal(body.data.status, 'pending');
    assert.equal(body.data.commitSha, 'abcdef1234');
    assert.equal(body.data.startedAt, null);
    assert.equal(body.data.finishedAt, null);
    assert.equal('__v' in body.data, false);

    assert.equal(persistedPayload.environment, 'production');
    assert.equal(String(persistedPayload.initiatedBy), String(adminId));
    assert.equal(persistedPayload.status, 'pending');

    assert.equal(auditCalls.length, 1);
    assert.equal(String(auditCalls[0].actor), String(adminId));
    assert.equal(auditCalls[0].actorType, 'user');
    assert.equal(auditCalls[0].action, 'DEPLOYMENT_CREATED');
    assert.equal(auditCalls[0].targetModel, 'Deployment');
    assert.equal(String(auditCalls[0].targetId), String(deploymentId));
    assert.equal(auditCalls[0].status, 'success');

    assert.equal(tracker.startCalls, 1);
    assert.equal(tracker.commitCalls, 1);
    assert.equal(tracker.abortCalls, 0);
    assert.equal(tracker.endCalls, 1);
    assert.equal(seenSessions.length, 2);
    assert.ok(seenSessions[0]);
    assert.ok(seenSessions.every((s) => s === tracker.sessions[0]));
  });

  it('Developer creates a deployment for their own active service', async () => {
    const token = signToken(usersById.get(String(devOneId)));
    const serviceId = new mongoose.Types.ObjectId();

    Service.findById = async () =>
      new Service({
        _id: serviceId,
        name: 'auth-api',
        environment: 'staging',
        isActive: true,
        owner: devOneId,
      });

    Deployment.create = async (payload) => {
      const docPayload = unwrapCreateDoc(payload);
      const created = new Deployment({
        _id: new mongoose.Types.ObjectId(),
        ...docPayload,
      });
      return Array.isArray(payload) ? [created] : created;
    };

    AuditLog.create = async (entry) => entry;

    const res = await fetch(`${baseUrl}/api/deployments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        service: String(serviceId),
        version: 'v1.0.0',
        commitSha: '1234567',
      }),
    });

    const body = await res.json();
    assert.equal(res.status, 201);
    assert.equal(body.data.initiatedBy, String(devOneId));
    assert.equal(body.data.environment, 'staging');
    assert.equal(body.data.status, 'pending');
  });

  it('Developer cannot create a deployment for another user service (403)', async () => {
    const token = signToken(usersById.get(String(devTwoId)));
    const serviceId = new mongoose.Types.ObjectId();

    Service.findById = async () =>
      new Service({
        _id: serviceId,
        name: 'dev-one-service',
        environment: 'staging',
        isActive: true,
        owner: devOneId,
      });

    const res = await fetch(`${baseUrl}/api/deployments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        service: String(serviceId),
        version: 'v1.0.1',
        commitSha: '1234567',
      }),
    });

    assert.equal(res.status, 403);
  });

  it('Viewer cannot create a deployment or change deployment status (403)', async () => {
    const viewerToken = signToken(usersById.get(String(viewerId)));
    const serviceId = new mongoose.Types.ObjectId();
    const deploymentId = new mongoose.Types.ObjectId();

    const createRes = await fetch(`${baseUrl}/api/deployments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${viewerToken}`,
      },
      body: JSON.stringify({
        service: String(serviceId),
        version: 'v1.0.0',
        commitSha: '1234567',
      }),
    });
    assert.equal(createRes.status, 403);

    const statusRes = await fetch(
      `${baseUrl}/api/deployments/${deploymentId}/status`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${viewerToken}`,
        },
        body: JSON.stringify({ status: 'in_progress' }),
      }
    );
    assert.equal(statusRes.status, 403);
  });

  it('rejects client-supplied startedAt/finishedAt on creation and arbitrary fields with 400', async () => {
    const token = signToken(usersById.get(String(adminId)));
    const serviceId = new mongoose.Types.ObjectId();

    for (const badBody of [
      {
        service: String(serviceId),
        version: 'v1.0.0',
        commitSha: '1234567',
        startedAt: new Date().toISOString(),
      },
      {
        service: String(serviceId),
        version: 'v1.0.0',
        commitSha: '1234567',
        finishedAt: new Date().toISOString(),
      },
      {
        service: String(serviceId),
        version: 'v1.0.0',
        commitSha: '1234567',
        extraField: 'not-allowed',
      },
    ]) {
      const res = await fetch(`${baseUrl}/api/deployments`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(badBody),
      });
      assert.equal(res.status, 400);
    }
  });

  it('returns 404 for non-existent Service and 400 for inactive Service', async () => {
    const token = signToken(usersById.get(String(adminId)));
    const missingServiceId = new mongoose.Types.ObjectId();
    const inactiveServiceId = new mongoose.Types.ObjectId();

    Service.findById = async (id) => {
      if (String(id) === String(inactiveServiceId)) {
        return new Service({
          _id: inactiveServiceId,
          name: 'retired-service',
          environment: 'production',
          isActive: false,
          owner: adminId,
        });
      }
      return null;
    };

    const missingRes = await fetch(`${baseUrl}/api/deployments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        service: String(missingServiceId),
        version: 'v1.0.0',
        commitSha: '1234567',
      }),
    });
    assert.equal(missingRes.status, 404);

    const inactiveRes = await fetch(`${baseUrl}/api/deployments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        service: String(inactiveServiceId),
        version: 'v1.0.0',
        commitSha: '1234567',
      }),
    });
    assert.equal(inactiveRes.status, 400);
  });

  it('returns 400 for invalid ObjectId and 404 for missing deployment', async () => {
    const token = signToken(usersById.get(String(adminId)));

    const invalidGet = await fetch(`${baseUrl}/api/deployments/bad-id`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(invalidGet.status, 400);

    const invalidStatus = await fetch(
      `${baseUrl}/api/deployments/bad-id/status`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ status: 'in_progress' }),
      }
    );
    assert.equal(invalidStatus.status, 400);

    const missingId = new mongoose.Types.ObjectId();
    Deployment.findById = async () => null;

    const missingGet = await fetch(`${baseUrl}/api/deployments/${missingId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(missingGet.status, 404);

    const missingPatch = await fetch(
      `${baseUrl}/api/deployments/${missingId}/status`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ status: 'in_progress' }),
      }
    );
    assert.equal(missingPatch.status, 404);
  });

  it('supports pagination, filters, and sorting on GET /api/deployments while Viewer sees safe deployment DTO only', async () => {
    const viewerToken = signToken(usersById.get(String(viewerId)));
    const serviceId = new mongoose.Types.ObjectId();
    let capturedFilter = null;
    let capturedSort = null;
    let capturedSkip = null;
    let capturedLimit = null;

    Deployment.countDocuments = async (filter) => {
      capturedFilter = filter;
      return 12;
    };
    Deployment.find = () => ({
      sort: (sort) => {
        capturedSort = sort;
        return {
          skip: (skip) => {
            capturedSkip = skip;
            return {
              limit: async (limit) => {
                capturedLimit = limit;
                return [
                  new Deployment({
                    _id: new mongoose.Types.ObjectId(),
                    service: {
                      _id: serviceId,
                      repositoryUrl: 'https://github.com/secret/repo',
                      healthCheckUrl: 'https://internal.local/health',
                    },
                    environment: 'production',
                    version: 'v3.0.0',
                    commitSha: 'deadbeef',
                    status: 'successful',
                    initiatedBy: devOneId,
                  }),
                ];
              },
            };
          },
        };
      },
    });

    const res = await fetch(
      `${baseUrl}/api/deployments?page=2&limit=5&service=${serviceId}&environment=production&status=successful&initiatedBy=${devOneId}&sortBy=version&sortOrder=asc`,
      {
        headers: { Authorization: `Bearer ${viewerToken}` },
      }
    );

    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(body.success, true);
    assert.deepEqual(body.pagination, {
      total: 12,
      page: 2,
      limit: 5,
      pages: 3,
    });
    assert.equal(capturedFilter.service, String(serviceId));
    assert.equal(capturedFilter.environment, 'production');
    assert.equal(capturedFilter.status, 'successful');
    assert.equal(capturedFilter.initiatedBy, String(devOneId));
    assert.deepEqual(capturedSort, { version: 1 });
    assert.equal(capturedSkip, 5);
    assert.equal(capturedLimit, 5);

    // Ensure no unauthorized service details leak in deployment DTO
    assert.equal(body.data[0].service, String(serviceId));
    assert.equal('repositoryUrl' in body.data[0], false);
    assert.equal('healthCheckUrl' in body.data[0], false);
  });

  it('restricts Developer access on list, detail, and status updates to owned services only', async () => {
    const devTwoToken = signToken(usersById.get(String(devTwoId)));
    const ownedServiceId = new mongoose.Types.ObjectId();
    const otherServiceId = new mongoose.Types.ObjectId();
    const otherDeploymentId = new mongoose.Types.ObjectId();
    let capturedListFilter = null;

    Service.find = () => ({
      select: async () => [{ _id: ownedServiceId }],
    });

    Deployment.countDocuments = async (filter) => {
      capturedListFilter = filter;
      return 0;
    };
    Deployment.find = () => ({
      sort: () => ({
        skip: () => ({
          limit: async () => [],
        }),
      }),
    });

    const listRes = await fetch(`${baseUrl}/api/deployments`, {
      headers: { Authorization: `Bearer ${devTwoToken}` },
    });
    assert.equal(listRes.status, 200);
    assert.deepEqual(
      capturedListFilter.service.$in.map(String),
      [String(ownedServiceId)]
    );

    const filteredOtherRes = await fetch(
      `${baseUrl}/api/deployments?service=${otherServiceId}`,
      {
        headers: { Authorization: `Bearer ${devTwoToken}` },
      }
    );
    const filteredOtherBody = await filteredOtherRes.json();
    assert.equal(filteredOtherRes.status, 200);
    assert.deepEqual(filteredOtherBody.data, []);
    assert.equal(filteredOtherBody.pagination.total, 0);

    Deployment.findById = async () =>
      new Deployment({
        _id: otherDeploymentId,
        service: otherServiceId,
        environment: 'production',
        version: 'v1.0.0',
        commitSha: '1234567',
        status: 'pending',
        initiatedBy: devOneId,
      });

    Service.findById = async () =>
      new Service({
        _id: otherServiceId,
        name: 'dev-one-only',
        environment: 'production',
        isActive: true,
        owner: devOneId,
      });

    const detailOtherRes = await fetch(
      `${baseUrl}/api/deployments/${otherDeploymentId}`,
      {
        headers: { Authorization: `Bearer ${devTwoToken}` },
      }
    );
    assert.equal(detailOtherRes.status, 404);

    const statusOtherRes = await fetch(
      `${baseUrl}/api/deployments/${otherDeploymentId}/status`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${devTwoToken}`,
        },
        body: JSON.stringify({ status: 'in_progress' }),
      }
    );
    assert.equal(statusOtherRes.status, 403);
  });

  it('executes valid status transitions with server-controlled timestamps and audit logs', async () => {
    const devOneToken = signToken(usersById.get(String(devOneId)));
    const serviceId = new mongoose.Types.ObjectId();
    const deploymentId = new mongoose.Types.ObjectId();
    const auditCalls = [];

    const doc = new Deployment({
      _id: deploymentId,
      service: serviceId,
      environment: 'staging',
      version: 'v1.2.0',
      commitSha: 'abcdef1',
      status: 'pending',
      initiatedBy: devOneId,
    });

    Service.findById = async () =>
      new Service({
        _id: serviceId,
        name: 'api-core',
        environment: 'staging',
        isActive: true,
        owner: devOneId,
      });
    Deployment.findById = async () => new Deployment(doc.toObject());
    attachAtomicDeploymentStatusMock(doc);
    AuditLog.create = async (entry) => {
      const normalized = unwrapCreateDoc(entry);
      auditCalls.push(normalized);
      return normalized;
    };

    // pending -> in_progress sets startedAt
    const step1 = await fetch(
      `${baseUrl}/api/deployments/${deploymentId}/status`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${devOneToken}`,
        },
        body: JSON.stringify({ status: 'in_progress' }),
      }
    );
    const body1 = await step1.json();
    assert.equal(step1.status, 200);
    assert.equal(body1.data.status, 'in_progress');
    assert.ok(body1.data.startedAt);
    assert.equal(body1.data.finishedAt, null);

    // in_progress -> successful sets finishedAt
    const step2 = await fetch(
      `${baseUrl}/api/deployments/${deploymentId}/status`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${devOneToken}`,
        },
        body: JSON.stringify({ status: 'successful' }),
      }
    );
    const body2 = await step2.json();
    assert.equal(step2.status, 200);
    assert.equal(body2.data.status, 'successful');
    assert.ok(body2.data.startedAt);
    assert.ok(body2.data.finishedAt);

    assert.equal(auditCalls.length, 2);
    assert.equal(auditCalls[0].action, 'DEPLOYMENT_STATUS_CHANGED');
    assert.equal(auditCalls[0].targetModel, 'Deployment');
    assert.equal(auditCalls[0].metadata.previousStatus, 'pending');
    assert.equal(auditCalls[0].metadata.newStatus, 'in_progress');
    assert.equal(auditCalls[1].metadata.previousStatus, 'in_progress');
    assert.equal(auditCalls[1].metadata.newStatus, 'successful');

    // pending -> failed is also allowed directly
    const failedDoc = new Deployment({
      _id: new mongoose.Types.ObjectId(),
      service: serviceId,
      environment: 'staging',
      version: 'v1.2.1',
      commitSha: 'abcdef2',
      status: 'pending',
      initiatedBy: devOneId,
    });
    Deployment.findById = async () => new Deployment(failedDoc.toObject());
    attachAtomicDeploymentStatusMock(failedDoc);

    const directFailRes = await fetch(
      `${baseUrl}/api/deployments/${failedDoc._id}/status`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${devOneToken}`,
        },
        body: JSON.stringify({ status: 'failed' }),
      }
    );
    const directFailBody = await directFailRes.json();
    assert.equal(directFailRes.status, 200);
    assert.equal(directFailBody.data.status, 'failed');
    assert.equal(directFailBody.data.startedAt, null);
    assert.ok(directFailBody.data.finishedAt);
  });

  it('rejects invalid, repeated, terminal transitions and extra fields on status update', async () => {
    const adminToken = signToken(usersById.get(String(adminId)));
    const serviceId = new mongoose.Types.ObjectId();

    const makeDoc = (status) => {
      const d = new Deployment({
        _id: new mongoose.Types.ObjectId(),
        service: serviceId,
        environment: 'production',
        version: 'v1.0.0',
        commitSha: '1234567',
        status,
        initiatedBy: adminId,
      });
      d.save = async () => d;
      return d;
    };

    // Repeating current status
    const pendingDoc = makeDoc('pending');
    Deployment.findById = async () => pendingDoc;
    const repeatRes = await fetch(
      `${baseUrl}/api/deployments/${pendingDoc._id}/status`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ status: 'pending' }),
      }
    );
    assert.equal(repeatRes.status, 400);

    // Unsupported pending -> successful skip
    const skipRes = await fetch(
      `${baseUrl}/api/deployments/${pendingDoc._id}/status`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ status: 'successful' }),
      }
    );
    assert.equal(skipRes.status, 400);

    // Terminal transitions from successful and failed
    for (const terminalStatus of ['successful', 'failed']) {
      const termDoc = makeDoc(terminalStatus);
      Deployment.findById = async () => termDoc;

      const termRes = await fetch(
        `${baseUrl}/api/deployments/${termDoc._id}/status`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({ status: 'in_progress' }),
        }
      );
      assert.equal(termRes.status, 400);
    }

    // Extra timestamp/arbitrary fields rejected with 400
    const extraRes = await fetch(
      `${baseUrl}/api/deployments/${pendingDoc._id}/status`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          status: 'in_progress',
          startedAt: new Date().toISOString(),
        }),
      }
    );
    assert.equal(extraRes.status, 400);
  });

  it('does not silently swallow audit log failures on deployment creation', async () => {
    const adminToken = signToken(usersById.get(String(adminId)));
    const serviceId = new mongoose.Types.ObjectId();

    Service.findById = async () =>
      new Service({
        _id: serviceId,
        name: 'audit-svc',
        environment: 'production',
        isActive: true,
        owner: adminId,
      });
    Deployment.create = async (payload) => {
      const docPayload = unwrapCreateDoc(payload);
      const created = new Deployment({
        _id: new mongoose.Types.ObjectId(),
        ...docPayload,
      });
      return Array.isArray(payload) ? [created] : created;
    };
    AuditLog.create = async () => {
      throw new Error('Audit write failed');
    };

    const res = await fetch(`${baseUrl}/api/deployments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        service: String(serviceId),
        version: 'v1.0.0',
        commitSha: '1234567',
      }),
    });

    assert.equal(res.status, 500);
  });

  it('aborts createDeployment transaction on audit failure, rolls back Deployment, returns sanitized 500, and retries without duplicates', async () => {
    const adminToken = signToken(usersById.get(String(adminId)));
    const serviceId = new mongoose.Types.ObjectId();
    const tracker = {
      sessions: [],
      startCalls: 0,
      commitCalls: 0,
      abortCalls: 0,
      endCalls: 0,
    };
    const seenSessions = [];

    // In-memory staged vs. committed simulation for transactional rollback verification.
    const committedDeployments = [];
    let stagedDeployments = [];
    const committedAudits = [];

    mongoose.startSession = async () => {
      const session = createMockSession(tracker);
      const origCommit = session.commitTransaction.bind(session);
      const origAbort = session.abortTransaction.bind(session);
      session.commitTransaction = async () => {
        for (const dep of stagedDeployments) {
          committedDeployments.push(dep);
        }
        stagedDeployments = [];
        await origCommit();
      };
      session.abortTransaction = async () => {
        stagedDeployments = [];
        await origAbort();
      };
      return session;
    };

    Service.findById = async () =>
      new Service({
        _id: serviceId,
        name: 'rollback-deploy-svc',
        environment: 'production',
        isActive: true,
        owner: devOneId,
      });
    Deployment.create = async (payload, opts) => {
      const docPayload = unwrapCreateDoc(payload);
      seenSessions.push(opts?.session);
      const created = new Deployment({
        _id: new mongoose.Types.ObjectId(),
        ...docPayload,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      stagedDeployments.push(created);
      return Array.isArray(payload) ? [created] : created;
    };
    AuditLog.create = async (_entry, opts) => {
      seenSessions.push(opts?.session);
      throw new Error('Sensitive internal DEPLOYMENT_CREATED DB error');
    };

    const failRes = await fetch(`${baseUrl}/api/deployments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        service: String(serviceId),
        version: 'v4.0.0',
        commitSha: 'fedcba1',
      }),
    });
    const failBody = await failRes.json();

    assert.equal(failRes.status, 500);
    assert.equal(failBody.success, false);
    assert.equal(failBody.message, 'Internal server error');
    assert.equal(
      JSON.stringify(failBody).includes('Sensitive internal DEPLOYMENT_CREATED DB error'),
      false
    );
    assert.equal(committedDeployments.length, 0);
    assert.equal(stagedDeployments.length, 0);
    assert.equal(tracker.startCalls, 1);
    assert.equal(tracker.commitCalls, 0);
    assert.equal(tracker.abortCalls, 1);
    assert.equal(tracker.endCalls, 1);
    assert.equal(seenSessions.length, 2);
    assert.ok(seenSessions[0]);
    assert.ok(seenSessions.every((s) => s === tracker.sessions[0]));

    // Retry after audit recovery creates exactly one committed deployment.
    AuditLog.create = async (entry, opts) => {
      const normalized = unwrapCreateDoc(entry);
      committedAudits.push({ entry: normalized, session: opts?.session });
      return entry;
    };

    const retryRes = await fetch(`${baseUrl}/api/deployments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        service: String(serviceId),
        version: 'v4.0.0',
        commitSha: 'fedcba1',
      }),
    });
    const retryBody = await retryRes.json();

    assert.equal(retryRes.status, 201);
    assert.equal(retryBody.data.version, 'v4.0.0');
    assert.equal(retryBody.data.status, 'pending');
    assert.equal(committedDeployments.length, 1);
    assert.equal(committedAudits.length, 1);
    assert.equal(committedAudits[0].entry.action, 'DEPLOYMENT_CREATED');
    assert.equal(committedAudits[0].session, tracker.sessions[1]);
    assert.equal(tracker.commitCalls, 1);
    assert.equal(tracker.abortCalls, 1);
    assert.equal(tracker.endCalls, 2);
  });

  it('createDeployment reuses caller transaction session without starting nested transactions', async () => {
    const serviceId = new mongoose.Types.ObjectId();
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
    Service.findById = async () =>
      new Service({
        _id: serviceId,
        name: 'outer-session-deploy-svc',
        environment: 'staging',
        isActive: true,
        owner: devOneId,
      });
    Deployment.create = async (payload, opts) => {
      const docPayload = unwrapCreateDoc(payload);
      seenSessions.push(opts?.session);
      return [
        new Deployment({
          _id: new mongoose.Types.ObjectId(),
          ...docPayload,
          createdAt: new Date(),
          updatedAt: new Date(),
        }),
      ];
    };
    AuditLog.create = async (entry, opts) => {
      seenSessions.push(opts?.session);
      return entry;
    };

    const created = await createDeployment({
      data: {
        service: String(serviceId),
        version: 'v2.5.0',
        commitSha: '1122334',
      },
      currentUser: usersById.get(String(devOneId)),
      ipAddress: '127.0.0.1',
      session: outerSession,
    });

    assert.equal(created.version, 'v2.5.0');
    assert.equal(created.status, 'pending');
    assert.equal(startSessionCalled, false);
    assert.equal(outerTracker.startCalls, 0);
    assert.equal(outerTracker.commitCalls, 0);
    assert.equal(outerTracker.abortCalls, 0);
    assert.equal(outerTracker.endCalls, 0);
    assert.equal(seenSessions.length, 2);
    assert.ok(seenSessions.every((s) => s === outerSession));
  });

  it('allows Admin and Viewer global deployment reads across services', async () => {
    const adminToken = signToken(usersById.get(String(adminId)));
    const viewerToken = signToken(usersById.get(String(viewerId)));
    const otherDeploymentId = new mongoose.Types.ObjectId();
    const otherServiceId = new mongoose.Types.ObjectId();

    Deployment.countDocuments = async () => 1;
    Deployment.find = () => ({
      sort: () => ({
        skip: () => ({
          limit: async () => [
            new Deployment({
              _id: otherDeploymentId,
              service: otherServiceId,
              environment: 'production',
              version: 'v1.0.0',
              commitSha: '1234567',
              status: 'successful',
              initiatedBy: devOneId,
            }),
          ],
        }),
      }),
    });
    Deployment.findById = async () =>
      new Deployment({
        _id: otherDeploymentId,
        service: otherServiceId,
        environment: 'production',
        version: 'v1.0.0',
        commitSha: '1234567',
        status: 'successful',
        initiatedBy: devOneId,
      });

    for (const token of [adminToken, viewerToken]) {
      const listRes = await fetch(`${baseUrl}/api/deployments`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(listRes.status, 200);
      assert.equal((await listRes.json()).data.length, 1);

      const detailRes = await fetch(
        `${baseUrl}/api/deployments/${otherDeploymentId}`,
        {
          headers: { Authorization: `Bearer ${token}` },
        }
      );
      assert.equal(detailRes.status, 200);
    }
  });

  it('blocks starting a pending deployment on an inactive service, while allowing in_progress deployments to complete or fail', async () => {
    const adminToken = signToken(usersById.get(String(adminId)));
    const devOneToken = signToken(usersById.get(String(devOneId)));
    const inactiveServiceId = new mongoose.Types.ObjectId();

    Service.findById = async () =>
      new Service({
        _id: inactiveServiceId,
        name: 'deactivated-svc',
        environment: 'production',
        isActive: false,
        owner: devOneId,
      });
    AuditLog.create = async (entry) => entry;

    const pendingDoc = new Deployment({
      _id: new mongoose.Types.ObjectId(),
      service: inactiveServiceId,
      environment: 'production',
      version: 'v1.0.0',
      commitSha: '1234567',
      status: 'pending',
      initiatedBy: devOneId,
    });
    Deployment.findById = async () => new Deployment(pendingDoc.toObject());
    attachAtomicDeploymentStatusMock(pendingDoc);

    // Both Admin and Developer are blocked from moving pending -> in_progress on an inactive service
    for (const token of [adminToken, devOneToken]) {
      const startRes = await fetch(
        `${baseUrl}/api/deployments/${pendingDoc._id}/status`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ status: 'in_progress' }),
        }
      );
      assert.equal(startRes.status, 400);
      assert.equal(pendingDoc.status, 'pending');
    }

    // Pending -> failed is still allowed on an inactive service
    const failPendingRes = await fetch(
      `${baseUrl}/api/deployments/${pendingDoc._id}/status`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${devOneToken}`,
        },
        body: JSON.stringify({ status: 'failed' }),
      }
    );
    assert.equal(failPendingRes.status, 200);
    assert.equal((await failPendingRes.json()).data.status, 'failed');

    // Already running (in_progress) deployment can still reach successful or failed even if service was deactivated
    for (const targetStatus of ['successful', 'failed']) {
      const runningDoc = new Deployment({
        _id: new mongoose.Types.ObjectId(),
        service: inactiveServiceId,
        environment: 'production',
        version: 'v1.0.1',
        commitSha: 'abcdef1',
        status: 'in_progress',
        initiatedBy: devOneId,
        startedAt: new Date(Date.now() - 1000),
      });
      Deployment.findById = async () => new Deployment(runningDoc.toObject());
      attachAtomicDeploymentStatusMock(runningDoc);

      const finishRes = await fetch(
        `${baseUrl}/api/deployments/${runningDoc._id}/status`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${devOneToken}`,
          },
          body: JSON.stringify({ status: targetStatus }),
        }
      );
      const finishBody = await finishRes.json();
      assert.equal(finishRes.status, 200);
      assert.equal(finishBody.data.status, targetStatus);
      assert.ok(finishBody.data.finishedAt);
    }
  });

  it('prevents lost updates on competing in_progress -> successful and in_progress -> failed transitions with 409 and writes one audit log', async () => {
    const devOneToken = signToken(usersById.get(String(devOneId)));
    const serviceId = new mongoose.Types.ObjectId();
    const deploymentId = new mongoose.Types.ObjectId();
    const auditCalls = [];
    const capturedUpdates = [];
    const tracker = {
      sessions: [],
      startCalls: 0,
      commitCalls: 0,
      abortCalls: 0,
      endCalls: 0,
    };

    mongoose.startSession = async () => createMockSession(tracker);
    Service.findById = async () =>
      new Service({
        _id: serviceId,
        name: 'payments-api',
        environment: 'production',
        isActive: true,
        owner: devOneId,
      });

    const startedAt = new Date('2026-12-10T09:00:00.000Z');
    const doc = new Deployment({
      _id: deploymentId,
      service: serviceId,
      environment: 'production',
      version: 'v3.0.0',
      commitSha: 'abc1234',
      status: 'in_progress',
      initiatedBy: devOneId,
      startedAt,
      finishedAt: null,
    });

    // Barrier forces both concurrent requests to read `in_progress` before either updates.
    let releaseReads;
    const bothReadPromise = new Promise((resolve) => {
      releaseReads = resolve;
    });
    let readCount = 0;

    Deployment.findById = async () => {
      const snapshot = new Deployment(doc.toObject());
      readCount += 1;
      if (readCount === 2) {
        releaseReads();
      }
      await bothReadPromise;
      return snapshot;
    };

    attachAtomicDeploymentStatusMock(doc, capturedUpdates);

    AuditLog.create = async (entry, opts) => {
      const normalized = unwrapCreateDoc(entry);
      auditCalls.push({ entry: normalized, session: opts?.session });
      return entry;
    };

    const [successRes, failedRes] = await Promise.all([
      fetch(`${baseUrl}/api/deployments/${deploymentId}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${devOneToken}`,
        },
        body: JSON.stringify({ status: 'successful' }),
      }),
      fetch(`${baseUrl}/api/deployments/${deploymentId}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${devOneToken}`,
        },
        body: JSON.stringify({ status: 'failed' }),
      }),
    ]);

    const successBody = await successRes.json();
    const failedBody = await failedRes.json();
    const results = [
      { status: successRes.status, body: successBody, target: 'successful' },
      { status: failedRes.status, body: failedBody, target: 'failed' },
    ];

    const winner = results.find((r) => r.status === 200);
    const loser = results.find((r) => r.status === 409);

    assert.ok(winner, 'Expected exactly one request to succeed with 200');
    assert.ok(loser, 'Expected competing stale request to fail with 409');
    assert.equal(loser.body.success, false);
    assert.match(
      loser.body.message,
      /Deployment status was updated by another request/i
    );
    assert.equal(doc.status, winner.target);
    assert.equal(winner.body.data.status, winner.target);
    assert.ok(winner.body.data.finishedAt);

    assert.equal(capturedUpdates.length, 2);
    for (const call of capturedUpdates) {
      assert.deepEqual(call.filter, {
        _id: deploymentId,
        status: 'in_progress',
      });
      assert.equal(call.options.new, true);
      assert.equal(call.options.runValidators, true);
      assert.ok(call.options.session);
    }

    assert.equal(auditCalls.length, 1);
    assert.equal(auditCalls[0].entry.action, 'DEPLOYMENT_STATUS_CHANGED');
    assert.equal(auditCalls[0].entry.metadata.previousStatus, 'in_progress');
    assert.equal(auditCalls[0].entry.metadata.newStatus, winner.target);
    assert.equal(tracker.commitCalls, 1);
    assert.equal(tracker.abortCalls, 1);
    assert.equal(tracker.endCalls, 2);
  });

  it('prevents concurrent pending -> in_progress and pending -> failed overwrite with 409', async () => {
    const adminToken = signToken(usersById.get(String(adminId)));
    const serviceId = new mongoose.Types.ObjectId();
    const deploymentId = new mongoose.Types.ObjectId();
    const auditCalls = [];

    Service.findById = async () =>
      new Service({
        _id: serviceId,
        name: 'worker-svc',
        environment: 'staging',
        isActive: true,
        owner: devOneId,
      });

    const doc = new Deployment({
      _id: deploymentId,
      service: serviceId,
      environment: 'staging',
      version: 'v1.4.0',
      commitSha: 'def5678',
      status: 'pending',
      initiatedBy: adminId,
    });

    let releaseReads;
    const bothReadPromise = new Promise((resolve) => {
      releaseReads = resolve;
    });
    let readCount = 0;

    Deployment.findById = async () => {
      const snapshot = new Deployment(doc.toObject());
      readCount += 1;
      if (readCount === 2) {
        releaseReads();
      }
      await bothReadPromise;
      return snapshot;
    };

    attachAtomicDeploymentStatusMock(doc);

    AuditLog.create = async (entry) => {
      auditCalls.push(unwrapCreateDoc(entry));
      return entry;
    };

    const [startRes, failRes] = await Promise.all([
      fetch(`${baseUrl}/api/deployments/${deploymentId}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ status: 'in_progress' }),
      }),
      fetch(`${baseUrl}/api/deployments/${deploymentId}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ status: 'failed' }),
      }),
    ]);

    const outcomes = [
      { status: startRes.status, body: await startRes.json(), target: 'in_progress' },
      { status: failRes.status, body: await failRes.json(), target: 'failed' },
    ];
    const winner = outcomes.find((o) => o.status === 200);
    const loser = outcomes.find((o) => o.status === 409);

    assert.ok(winner);
    assert.ok(loser);
    assert.equal(doc.status, winner.target);
    assert.equal(auditCalls.length, 1);
    assert.equal(auditCalls[0].metadata.previousStatus, 'pending');
    assert.equal(auditCalls[0].metadata.newStatus, winner.target);
  });

  it('aborts transaction, rolls back deployment status, and propagates session when audit logging fails or status is stale', async () => {
    const adminToken = signToken(usersById.get(String(adminId)));
    const serviceId = new mongoose.Types.ObjectId();
    const deploymentId = new mongoose.Types.ObjectId();

    Service.findById = async () =>
      new Service({
        _id: serviceId,
        name: 'tx-deploy-svc',
        environment: 'production',
        isActive: true,
        owner: devOneId,
      });

    // 1. Audit failure rolls back transactional status mutation
    {
      const tracker = {
        sessions: [],
        startCalls: 0,
        commitCalls: 0,
        abortCalls: 0,
        endCalls: 0,
      };
      const seenSessions = [];

      // Committed vs staged store simulation to verify rollback on abort
      let committedDoc = new Deployment({
        _id: deploymentId,
        service: serviceId,
        environment: 'production',
        version: 'v2.0.0',
        commitSha: '1234567',
        status: 'pending',
        initiatedBy: adminId,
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

      Deployment.findById = async () => new Deployment(committedDoc.toObject());
      Deployment.findOneAndUpdate = async (filter, update, opts) => {
        seenSessions.push(opts?.session);
        if (
          String(filter?._id) !== String(committedDoc._id) ||
          committedDoc.status !== filter?.status
        ) {
          return null;
        }
        stagedDoc = new Deployment({
          ...committedDoc.toObject(),
          ...update.$set,
        });
        return new Deployment(stagedDoc.toObject());
      };
      AuditLog.create = async (_entry, opts) => {
        seenSessions.push(opts?.session);
        throw new Error('Deployment audit log write failed');
      };

      const res = await fetch(
        `${baseUrl}/api/deployments/${deploymentId}/status`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({ status: 'in_progress' }),
        }
      );

      assert.equal(res.status, 500);
      assert.equal(committedDoc.status, 'pending');
      assert.equal(committedDoc.startedAt, null);
      assert.equal(tracker.startCalls, 1);
      assert.equal(tracker.commitCalls, 0);
      assert.equal(tracker.abortCalls, 1);
      assert.equal(tracker.endCalls, 1);
      assert.equal(seenSessions.length, 2);
      assert.ok(seenSessions.every((s) => s === tracker.sessions[0]));
    }

    // 2. Stale conditional update returns null -> 409, abort, zero audit writes
    {
      const tracker = {
        sessions: [],
        startCalls: 0,
        commitCalls: 0,
        abortCalls: 0,
        endCalls: 0,
      };
      let auditCalled = false;

      mongoose.startSession = async () => createMockSession(tracker);
      Deployment.findById = async () =>
        new Deployment({
          _id: deploymentId,
          service: serviceId,
          environment: 'production',
          version: 'v2.0.0',
          commitSha: '1234567',
          status: 'pending',
          initiatedBy: adminId,
        });
      Deployment.findOneAndUpdate = async () => null;
      AuditLog.create = async () => {
        auditCalled = true;
        return [];
      };

      const res = await fetch(
        `${baseUrl}/api/deployments/${deploymentId}/status`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({ status: 'in_progress' }),
        }
      );

      assert.equal(res.status, 409);
      assert.equal(auditCalled, false);
      assert.equal(tracker.commitCalls, 0);
      assert.equal(tracker.abortCalls, 1);
      assert.equal(tracker.endCalls, 1);
    }
  });

  it('reuses caller transaction session without starting nested transactions', async () => {
    const serviceId = new mongoose.Types.ObjectId();
    const deploymentId = new mongoose.Types.ObjectId();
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

    const doc = new Deployment({
      _id: deploymentId,
      service: serviceId,
      environment: 'production',
      version: 'v2.1.0',
      commitSha: 'abcdef3',
      status: 'pending',
      initiatedBy: adminId,
    });

    Deployment.findById = async () => new Deployment(doc.toObject());
    Deployment.findOneAndUpdate = async (filter, update, opts) => {
      seenSessions.push(opts?.session);
      if (doc.status !== filter?.status) return null;
      Object.assign(doc, update.$set);
      return new Deployment(doc.toObject());
    };
    AuditLog.create = async (entry, opts) => {
      seenSessions.push(opts?.session);
      return entry;
    };

    const updated = await updateDeploymentStatus({
      id: String(deploymentId),
      status: 'failed',
      currentUser: usersById.get(String(adminId)),
      ipAddress: '127.0.0.1',
      session: outerSession,
    });

    assert.equal(updated.status, 'failed');
    assert.equal(startSessionCalled, false);
    assert.equal(outerTracker.startCalls, 0);
    assert.equal(outerTracker.commitCalls, 0);
    assert.equal(outerTracker.abortCalls, 0);
    assert.equal(outerTracker.endCalls, 0);
    assert.equal(seenSessions.length, 2);
    assert.ok(seenSessions.every((s) => s === outerSession));
  });
});
