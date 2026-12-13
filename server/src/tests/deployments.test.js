const { describe, it, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

const app = require('../server');
const User = require('../models/User');
const Service = require('../models/Service');
const Deployment = require('../models/Deployment');
const AuditLog = require('../models/AuditLog');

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
const originalDeploymentCountDocuments = Deployment.countDocuments;
const originalAuditCreate = AuditLog.create;

function restoreModelMethods() {
  User.findById = async (id) => usersById.get(String(id)) || null;
  Service.find = originalServiceFind;
  Service.findById = originalServiceFindById;
  Deployment.create = originalDeploymentCreate;
  Deployment.find = originalDeploymentFind;
  Deployment.findById = originalDeploymentFindById;
  Deployment.countDocuments = originalDeploymentCountDocuments;
  AuditLog.create = originalAuditCreate;
}

describe('Phase 4 Deployments API (offline HTTP tests)', () => {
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
    Service.find = originalServiceFind;
    Service.findById = originalServiceFindById;
    Deployment.create = originalDeploymentCreate;
    Deployment.find = originalDeploymentFind;
    Deployment.findById = originalDeploymentFindById;
    Deployment.countDocuments = originalDeploymentCountDocuments;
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

  it('requires authentication on deployment endpoints (401 without token)', async () => {
    const res = await fetch(`${baseUrl}/api/deployments`);
    assert.equal(res.status, 401);
  });

  it('Admin creates a deployment, forces server fields, and logs DEPLOYMENT_CREATED', async () => {
    const token = signToken(usersById.get(String(adminId)));
    const serviceId = new mongoose.Types.ObjectId();
    const deploymentId = new mongoose.Types.ObjectId();
    const auditCalls = [];
    let persistedPayload = null;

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

    Deployment.create = async (payload) => {
      persistedPayload = payload;
      return new Deployment({
        _id: deploymentId,
        ...payload,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    };

    AuditLog.create = async (entry) => {
      auditCalls.push(entry);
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

    Deployment.create = async (payload) =>
      new Deployment({
        _id: new mongoose.Types.ObjectId(),
        ...payload,
      });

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
    doc.save = async () => doc;

    Service.findById = async () =>
      new Service({
        _id: serviceId,
        name: 'api-core',
        environment: 'staging',
        isActive: true,
        owner: devOneId,
      });
    Deployment.findById = async () => doc;
    AuditLog.create = async (entry) => {
      auditCalls.push(entry);
      return entry;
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
    failedDoc.save = async () => failedDoc;
    Deployment.findById = async () => failedDoc;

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
    Deployment.create = async (payload) =>
      new Deployment({
        _id: new mongoose.Types.ObjectId(),
        ...payload,
      });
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
    pendingDoc.save = async () => pendingDoc;
    Deployment.findById = async () => pendingDoc;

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
      runningDoc.save = async () => runningDoc;
      Deployment.findById = async () => runningDoc;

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
});
