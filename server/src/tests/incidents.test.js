const { describe, it, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

const app = require('../server');
const User = require('../models/User');
const Service = require('../models/Service');
const Deployment = require('../models/Deployment');
const Incident = require('../models/Incident');
const IncidentTimeline = require('../models/IncidentTimeline');
const AuditLog = require('../models/AuditLog');
const { runInTransaction } = require('../utils/transaction');

const TEST_JWT_SECRET = 'phase5-incidents-test-jwt-secret';

const adminId = new mongoose.Types.ObjectId();
const devOneId = new mongoose.Types.ObjectId();
const devTwoId = new mongoose.Types.ObjectId();
const inactiveDevId = new mongoose.Types.ObjectId();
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
    String(inactiveDevId),
    new User({
      _id: inactiveDevId,
      name: 'Inactive Dev',
      email: 'inactive-dev@example.com',
      passwordHash: '$2b$10$hash',
      role: 'developer',
      isActive: false,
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
const originalDeploymentFindById = Deployment.findById;
const originalIncidentCreate = Incident.create;
const originalIncidentFind = Incident.find;
const originalIncidentFindById = Incident.findById;
const originalIncidentFindOneAndUpdate = Incident.findOneAndUpdate;
const originalIncidentCountDocuments = Incident.countDocuments;
const originalTimelineCreate = IncidentTimeline.create;
const originalTimelineFind = IncidentTimeline.find;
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
  Service.find = originalServiceFind;
  Service.findById = originalServiceFindById;
  Deployment.findById = originalDeploymentFindById;
  Incident.create = originalIncidentCreate;
  Incident.find = originalIncidentFind;
  Incident.findById = originalIncidentFindById;
  Incident.findOneAndUpdate = originalIncidentFindOneAndUpdate;
  Incident.countDocuments = originalIncidentCountDocuments;
  IncidentTimeline.create = originalTimelineCreate;
  IncidentTimeline.find = originalTimelineFind;
  AuditLog.create = originalAuditCreate;
  mongoose.startSession = async () => createMockSession();
}

function matchesFilterCondition(doc, key, expected) {
  if (key === '$or' && Array.isArray(expected)) {
    return expected.some((branch) => matchesIncidentFilter(doc, branch));
  }

  const actual = doc[key];
  if (expected && typeof expected === 'object' && !Array.isArray(expected)) {
    if ('$exists' in expected) {
      const exists = actual !== undefined;
      return expected.$exists ? exists : !exists;
    }
    if (
      expected._bsontype === 'ObjectId' ||
      expected instanceof mongoose.Types.ObjectId
    ) {
      return (
        actual !== null &&
        actual !== undefined &&
        String(actual) === String(expected)
      );
    }
  }

  if (expected === null) {
    return actual === null || actual === undefined;
  }

  if (actual && typeof actual === 'object' && actual._bsontype === 'ObjectId') {
    return String(actual) === String(expected);
  }

  return actual === expected;
}

function matchesIncidentFilter(doc, filter = {}) {
  return Object.entries(filter).every(([key, expected]) =>
    matchesFilterCondition(doc, key, expected)
  );
}

function attachAtomicStatusMock(doc, capturedCalls = [], onUpdate = null) {
  Incident.findOneAndUpdate = async (filter, update, options) => {
    capturedCalls.push({ filter, update, options });
    if (!matchesIncidentFilter(doc, filter)) {
      return null;
    }

    const setFields = update?.$set || {};
    Object.assign(doc, setFields);
    if (onUpdate) {
      onUpdate(options);
    }
    return new Incident(doc.toObject());
  };
}

describe('Phase 5 Incidents API (offline HTTP tests)', () => {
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
    Deployment.findById = originalDeploymentFindById;
    Incident.create = originalIncidentCreate;
    Incident.find = originalIncidentFind;
    Incident.findById = originalIncidentFindById;
    Incident.findOneAndUpdate = originalIncidentFindOneAndUpdate;
    Incident.countDocuments = originalIncidentCountDocuments;
    IncidentTimeline.create = originalTimelineCreate;
    IncidentTimeline.find = originalTimelineFind;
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

  it('requires authentication on incident endpoints (401 without token)', async () => {
    const res = await fetch(`${baseUrl}/api/incidents`);
    assert.equal(res.status, 401);
  });

  it('Viewer has read-only access and receives 403 on all incident mutations', async () => {
    const viewerToken = signToken(usersById.get(String(viewerId)));
    const serviceId = new mongoose.Types.ObjectId();
    const incidentId = new mongoose.Types.ObjectId();
    const deploymentId = new mongoose.Types.ObjectId();

    const createRes = await fetch(`${baseUrl}/api/incidents`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${viewerToken}`,
      },
      body: JSON.stringify({
        title: 'API outage in production',
        description: 'All endpoints returning 502 Bad Gateway.',
        service: String(serviceId),
        severity: 'critical',
      }),
    });
    assert.equal(createRes.status, 403);

    const updateRes = await fetch(`${baseUrl}/api/incidents/${incidentId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${viewerToken}`,
      },
      body: JSON.stringify({ title: 'Updated title here' }),
    });
    assert.equal(updateRes.status, 403);

    const statusRes = await fetch(
      `${baseUrl}/api/incidents/${incidentId}/status`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${viewerToken}`,
        },
        body: JSON.stringify({ status: 'acknowledged' }),
      }
    );
    assert.equal(statusRes.status, 403);

    const commentRes = await fetch(
      `${baseUrl}/api/incidents/${incidentId}/comments`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${viewerToken}`,
        },
        body: JSON.stringify({ message: 'Viewer comment' }),
      }
    );
    assert.equal(commentRes.status, 403);

    const linkRes = await fetch(
      `${baseUrl}/api/incidents/${incidentId}/link-deployment`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${viewerToken}`,
        },
        body: JSON.stringify({ deploymentId: String(deploymentId) }),
      }
    );
    assert.equal(linkRes.status, 403);

    Incident.countDocuments = async () => 1;
    Incident.find = () => ({
      sort: () => ({
        skip: () => ({
          limit: async () => [
            new Incident({
              _id: incidentId,
              title: 'API latency spike',
              description: 'Latency exceeded 2 seconds on checkout.',
              service: serviceId,
              reportedBy: devOneId,
              severity: 'high',
              status: 'open',
            }),
          ],
        }),
      }),
    });

    const listRes = await fetch(`${baseUrl}/api/incidents`, {
      headers: { Authorization: `Bearer ${viewerToken}` },
    });
    assert.equal(listRes.status, 200);
  });

  it('Admin creates an incident with optional deployment and active developer assignee, creating timeline and audit log', async () => {
    const adminToken = signToken(usersById.get(String(adminId)));
    const serviceId = new mongoose.Types.ObjectId();
    const deploymentId = new mongoose.Types.ObjectId();
    const incidentId = new mongoose.Types.ObjectId();
    const timelineCalls = [];
    const auditCalls = [];

    Service.findById = async () =>
      new Service({
        _id: serviceId,
        name: 'checkout-api',
        environment: 'production',
        isActive: true,
        owner: devOneId,
      });

    Deployment.findById = async () =>
      new Deployment({
        _id: deploymentId,
        service: serviceId,
        environment: 'production',
        version: 'v2.0.0',
        commitSha: 'abcdef1',
        initiatedBy: devOneId,
      });

    Incident.create = async (payload) =>
      new Incident({
        _id: incidentId,
        ...unwrapCreateDoc(payload),
        createdAt: new Date(),
        updatedAt: new Date(),
      });

    IncidentTimeline.create = async (entry) => {
      const normalized = unwrapCreateDoc(entry);
      timelineCalls.push(normalized);
      return new IncidentTimeline({
        _id: new mongoose.Types.ObjectId(),
        ...normalized,
      });
    };

    AuditLog.create = async (entry) => {
      const normalized = unwrapCreateDoc(entry);
      auditCalls.push(normalized);
      return normalized;
    };

    const res = await fetch(`${baseUrl}/api/incidents`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        title: 'Checkout 500 errors after v2.0.0',
        description: 'Payment gateway timeouts increased right after deployment.',
        service: String(serviceId),
        deployment: String(deploymentId),
        severity: 'critical',
        assignedTo: String(devOneId),
      }),
    });

    const body = await res.json();
    assert.equal(res.status, 201);
    assert.equal(body.success, true);
    assert.equal(body.data.status, 'open');
    assert.equal(body.data.reportedBy, String(adminId));
    assert.equal(body.data.assignedTo, String(devOneId));
    assert.equal(body.data.deployment, String(deploymentId));
    assert.ok(body.data.startedAt);
    assert.equal(body.data.resolvedAt, null);
    assert.equal('__v' in body.data, false);

    assert.equal(timelineCalls.length, 1);
    assert.equal(timelineCalls[0].eventType, 'created');
    assert.equal(String(timelineCalls[0].author), String(adminId));
    assert.equal(timelineCalls[0].newStatus, 'open');
    assert.ok(timelineCalls[0].message);

    assert.equal(auditCalls.length, 1);
    assert.equal(auditCalls[0].action, 'INCIDENT_CREATED');
    assert.equal(auditCalls[0].targetModel, 'Incident');
    assert.equal(String(auditCalls[0].actor), String(adminId));
  });

  it('rejects client-controlled status, reportedBy, resolvedAt, or unsupported fields on POST /api/incidents', async () => {
    const adminToken = signToken(usersById.get(String(adminId)));
    const serviceId = new mongoose.Types.ObjectId();

    for (const extraPayload of [
      { status: 'resolved' },
      { reportedBy: String(devOneId) },
      { resolvedAt: new Date().toISOString() },
      { unknownField: true },
    ]) {
      const res = await fetch(`${baseUrl}/api/incidents`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          title: 'Valid incident title',
          description: 'Valid incident description text here.',
          service: String(serviceId),
          severity: 'high',
          ...extraPayload,
        }),
      });
      assert.equal(res.status, 400);
    }
  });

  it('rejects missing/inactive Service, mismatched Deployment, invalid/inactive assignee, and non-admin assignment on create', async () => {
    const adminToken = signToken(usersById.get(String(adminId)));
    const devOneToken = signToken(usersById.get(String(devOneId)));
    const missingServiceId = new mongoose.Types.ObjectId();
    const inactiveServiceId = new mongoose.Types.ObjectId();
    const activeServiceId = new mongoose.Types.ObjectId();
    const otherServiceId = new mongoose.Types.ObjectId();
    const missingDeploymentId = new mongoose.Types.ObjectId();
    const mismatchedDeploymentId = new mongoose.Types.ObjectId();

    Service.findById = async (id) => {
      if (String(id) === String(inactiveServiceId)) {
        return new Service({
          _id: inactiveServiceId,
          name: 'retired-svc',
          environment: 'staging',
          isActive: false,
          owner: devOneId,
        });
      }
      if (String(id) === String(activeServiceId)) {
        return new Service({
          _id: activeServiceId,
          name: 'active-svc',
          environment: 'production',
          isActive: true,
          owner: devOneId,
        });
      }
      return null;
    };

    Deployment.findById = async (id) => {
      if (String(id) === String(mismatchedDeploymentId)) {
        return new Deployment({
          _id: mismatchedDeploymentId,
          service: otherServiceId,
          environment: 'production',
          version: 'v1.0.0',
          commitSha: '1234567',
          initiatedBy: devOneId,
        });
      }
      return null;
    };

    // Missing service -> 404
    const missingSvcRes = await fetch(`${baseUrl}/api/incidents`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        title: 'Service missing test',
        description: 'Checking 404 on missing service.',
        service: String(missingServiceId),
        severity: 'low',
      }),
    });
    assert.equal(missingSvcRes.status, 404);

    // Inactive service -> 400
    const inactiveSvcRes = await fetch(`${baseUrl}/api/incidents`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        title: 'Inactive service test',
        description: 'Checking 400 on inactive service.',
        service: String(inactiveServiceId),
        severity: 'low',
      }),
    });
    assert.equal(inactiveSvcRes.status, 400);

    // Missing deployment -> 404
    const missingDepRes = await fetch(`${baseUrl}/api/incidents`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        title: 'Missing deployment test',
        description: 'Checking 404 on missing deployment.',
        service: String(activeServiceId),
        deployment: String(missingDeploymentId),
        severity: 'medium',
      }),
    });
    assert.equal(missingDepRes.status, 404);

    // Mismatched deployment -> 400
    const mismatchDepRes = await fetch(`${baseUrl}/api/incidents`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        title: 'Mismatched deployment test',
        description: 'Checking 400 on mismatched deployment.',
        service: String(activeServiceId),
        deployment: String(mismatchedDeploymentId),
        severity: 'medium',
      }),
    });
    assert.equal(mismatchDepRes.status, 400);

    // Non-developer assignee (Viewer) -> 400
    const nonDevAssigneeRes = await fetch(`${baseUrl}/api/incidents`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        title: 'Viewer assignee test',
        description: 'Checking viewer cannot be assigned.',
        service: String(activeServiceId),
        severity: 'medium',
        assignedTo: String(viewerId),
      }),
    });
    assert.equal(nonDevAssigneeRes.status, 400);

    // Inactive developer assignee -> 400
    const inactiveAssigneeRes = await fetch(`${baseUrl}/api/incidents`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        title: 'Inactive dev assignee test',
        description: 'Checking inactive developer cannot be assigned.',
        service: String(activeServiceId),
        severity: 'medium',
        assignedTo: String(inactiveDevId),
      }),
    });
    assert.equal(inactiveAssigneeRes.status, 400);

    // Non-admin Developer assigning another user during creation -> 403
    const devAssignOtherRes = await fetch(`${baseUrl}/api/incidents`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${devOneToken}`,
      },
      body: JSON.stringify({
        title: 'Dev assign other test',
        description: 'Non-admin developer cannot assign another user on create.',
        service: String(activeServiceId),
        severity: 'medium',
        assignedTo: String(devTwoId),
      }),
    });
    assert.equal(devAssignOtherRes.status, 403);
  });

  it('enforces service ownership on mutations even if a Developer is assignedTo the incident', async () => {
    const devTwoToken = signToken(usersById.get(String(devTwoId)));
    const serviceId = new mongoose.Types.ObjectId();
    const incidentId = new mongoose.Types.ObjectId();

    // Service is owned by devOneId, NOT devTwoId
    Service.findById = async () =>
      new Service({
        _id: serviceId,
        name: 'owned-by-dev-one',
        environment: 'production',
        isActive: true,
        owner: devOneId,
      });

    // Even though devTwoId is assignedTo this incident, assignment must NOT bypass ownership
    Incident.findById = async () =>
      new Incident({
        _id: incidentId,
        title: 'Assigned but not owner',
        description: 'Testing assignment does not bypass service ownership.',
        service: serviceId,
        reportedBy: adminId,
        assignedTo: devTwoId,
        severity: 'high',
        status: 'open',
      });

    const createOtherRes = await fetch(`${baseUrl}/api/incidents`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${devTwoToken}`,
      },
      body: JSON.stringify({
        title: 'Unauthorized create attempt',
        description: 'Dev two does not own dev one service.',
        service: String(serviceId),
        severity: 'low',
      }),
    });
    assert.equal(createOtherRes.status, 403);

    const updateRes = await fetch(`${baseUrl}/api/incidents/${incidentId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${devTwoToken}`,
      },
      body: JSON.stringify({ title: 'Should be forbidden' }),
    });
    assert.equal(updateRes.status, 403);

    const statusRes = await fetch(
      `${baseUrl}/api/incidents/${incidentId}/status`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${devTwoToken}`,
        },
        body: JSON.stringify({ status: 'acknowledged' }),
      }
    );
    assert.equal(statusRes.status, 403);

    const commentRes = await fetch(
      `${baseUrl}/api/incidents/${incidentId}/comments`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${devTwoToken}`,
        },
        body: JSON.stringify({ message: 'Should be forbidden' }),
      }
    );
    assert.equal(commentRes.status, 403);

    const linkRes = await fetch(
      `${baseUrl}/api/incidents/${incidentId}/link-deployment`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${devTwoToken}`,
        },
        body: JSON.stringify({
          deploymentId: String(new mongoose.Types.ObjectId()),
        }),
      }
    );
    assert.equal(linkRes.status, 403);
  });

  it('supports pagination, filters, sorting, and escaped-regex search on GET /api/incidents', async () => {
    const token = signToken(usersById.get(String(viewerId)));
    const serviceId = new mongoose.Types.ObjectId();
    let capturedFilter = null;
    let capturedSort = null;
    let capturedSkip = null;
    let capturedLimit = null;

    Incident.countDocuments = async (filter) => {
      capturedFilter = filter;
      return 15;
    };
    Incident.find = () => ({
      sort: (sort) => {
        capturedSort = sort;
        return {
          skip: (skip) => {
            capturedSkip = skip;
            return {
              limit: async (limit) => {
                capturedLimit = limit;
                return [
                  new Incident({
                    _id: new mongoose.Types.ObjectId(),
                    title: 'db.*(timeout)+? alert',
                    description: 'Connection pool saturated.',
                    service: serviceId,
                    reportedBy: adminId,
                    assignedTo: devOneId,
                    severity: 'critical',
                    status: 'investigating',
                  }),
                ];
              },
            };
          },
        };
      },
    });

    const rawSearch = 'db.*(timeout)+?';
    const res = await fetch(
      `${baseUrl}/api/incidents?page=2&limit=5&service=${serviceId}&severity=critical&status=investigating&assignedTo=${devOneId}&reportedBy=${adminId}&search=${encodeURIComponent(rawSearch)}&sortBy=severity&sortOrder=asc`,
      {
        headers: { Authorization: `Bearer ${token}` },
      }
    );

    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(body.success, true);
    assert.deepEqual(body.pagination, {
      total: 15,
      page: 2,
      limit: 5,
      pages: 3,
    });
    assert.equal(capturedFilter.service, String(serviceId));
    assert.equal(capturedFilter.severity, 'critical');
    assert.equal(capturedFilter.status, 'investigating');
    assert.equal(capturedFilter.assignedTo, String(devOneId));
    assert.equal(capturedFilter.reportedBy, String(adminId));
    assert.deepEqual(capturedSort, { severity: 1 });
    assert.equal(capturedSkip, 5);
    assert.equal(capturedLimit, 5);

    const expectedEscaped = 'db\\.\\*\\(timeout\\)\\+\\?';
    assert.deepEqual(capturedFilter.$or, [
      { title: { $regex: expectedEscaped, $options: 'i' } },
      { description: { $regex: expectedEscaped, $options: 'i' } },
    ]);
  });

  it('GET /api/incidents/:id returns incident with ascending timeline and handles 400/404', async () => {
    const token = signToken(usersById.get(String(viewerId)));

    const badIdRes = await fetch(`${baseUrl}/api/incidents/not-valid`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(badIdRes.status, 400);

    const missingId = new mongoose.Types.ObjectId();
    Incident.findById = async () => null;
    const missingRes = await fetch(`${baseUrl}/api/incidents/${missingId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(missingRes.status, 404);

    const incidentId = new mongoose.Types.ObjectId();
    const serviceId = new mongoose.Types.ObjectId();
    let capturedTimelineSort = null;

    Incident.findById = async () =>
      new Incident({
        _id: incidentId,
        title: 'Queue backlog growing',
        description: 'Worker consumer lag exceeded threshold.',
        service: serviceId,
        reportedBy: adminId,
        severity: 'high',
        status: 'open',
      });

    IncidentTimeline.find = () => ({
      sort: async (sortObj) => {
        capturedTimelineSort = sortObj;
        return [
          new IncidentTimeline({
            _id: new mongoose.Types.ObjectId(),
            incident: incidentId,
            eventType: 'created',
            message: 'Incident created',
            author: adminId,
            newStatus: 'open',
          }),
          new IncidentTimeline({
            _id: new mongoose.Types.ObjectId(),
            incident: incidentId,
            eventType: 'comment',
            message: 'Investigating worker logs',
            author: devOneId,
          }),
        ];
      },
    });

    const detailRes = await fetch(`${baseUrl}/api/incidents/${incidentId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const detailBody = await detailRes.json();

    assert.equal(detailRes.status, 200);
    assert.deepEqual(capturedTimelineSort, { createdAt: 1 });
    assert.equal(detailBody.data.id, String(incidentId));
    assert.equal(detailBody.data.timeline.length, 2);
    assert.equal(detailBody.data.timeline[0].eventType, 'created');
    assert.equal(detailBody.data.timeline[1].eventType, 'comment');
  });

  it('PATCH /api/incidents/:id updates allowed fields, emits severity_change and assignment timelines, enforces assignment rules, and rejects disallowed fields', async () => {
    const devOneToken = signToken(usersById.get(String(devOneId)));
    const adminToken = signToken(usersById.get(String(adminId)));
    const serviceId = new mongoose.Types.ObjectId();
    const incidentId = new mongoose.Types.ObjectId();
    const timelineCalls = [];
    const auditCalls = [];

    Service.findById = async () =>
      new Service({
        _id: serviceId,
        name: 'auth-api',
        environment: 'production',
        isActive: true,
        owner: devOneId,
      });

    const doc = new Incident({
      _id: incidentId,
      title: 'Auth token validation slow',
      description: 'JWT verify taking over 400ms under load.',
      service: serviceId,
      reportedBy: devOneId,
      assignedTo: null,
      severity: 'medium',
      status: 'open',
    });

    Incident.findById = async () => new Incident(doc.toObject());
    attachAtomicStatusMock(doc);
    IncidentTimeline.create = async (entry) => {
      const normalized = unwrapCreateDoc(entry);
      timelineCalls.push(normalized);
      return normalized;
    };
    AuditLog.create = async (entry) => {
      const normalized = unwrapCreateDoc(entry);
      auditCalls.push(normalized);
      return normalized;
    };

    // Empty body -> 400
    const emptyRes = await fetch(`${baseUrl}/api/incidents/${incidentId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${devOneToken}`,
      },
      body: JSON.stringify({}),
    });
    assert.equal(emptyRes.status, 400);

    // Protected lifecycle fields -> 400
    for (const disallowed of [
      { status: 'investigating' },
      { reportedBy: String(adminId) },
      { startedAt: new Date().toISOString() },
      { resolvedAt: new Date().toISOString() },
      { resolutionSummary: 'Fixed' },
    ]) {
      const badPatch = await fetch(`${baseUrl}/api/incidents/${incidentId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify(disallowed),
      });
      assert.equal(badPatch.status, 400);
    }

    // Non-admin Developer cannot assign a different Developer who doesn't own the service -> 403
    const assignOtherRes = await fetch(
      `${baseUrl}/api/incidents/${incidentId}`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${devOneToken}`,
        },
        body: JSON.stringify({ assignedTo: String(devTwoId) }),
      }
    );
    assert.equal(assignOtherRes.status, 403);

    // Owner Developer updates severity + assigns self -> 200 + 2 timeline entries + audit
    const validUpdateRes = await fetch(
      `${baseUrl}/api/incidents/${incidentId}`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${devOneToken}`,
        },
        body: JSON.stringify({
          title: 'Auth token validation critical latency',
          severity: 'critical',
          assignedTo: String(devOneId),
        }),
      }
    );
    const updateBody = await validUpdateRes.json();

    assert.equal(validUpdateRes.status, 200);
    assert.equal(updateBody.data.severity, 'critical');
    assert.equal(updateBody.data.assignedTo, String(devOneId));

    assert.equal(timelineCalls.length, 2);
    assert.equal(timelineCalls[0].eventType, 'severity_change');
    assert.equal(String(timelineCalls[0].author), String(devOneId));
    assert.equal(timelineCalls[1].eventType, 'assignment');
    assert.equal(String(timelineCalls[1].author), String(devOneId));

    assert.equal(auditCalls.length, 1);
    assert.equal(auditCalls[0].action, 'INCIDENT_UPDATED');
  });

  it('executes every allowed status transition, handles resolvedAt/resolutionSummary/reopen, and creates timelines + audit logs', async () => {
    const devOneToken = signToken(usersById.get(String(devOneId)));
    const serviceId = new mongoose.Types.ObjectId();
    const incidentId = new mongoose.Types.ObjectId();
    const timelineCalls = [];
    const auditCalls = [];

    Service.findById = async () =>
      new Service({
        _id: serviceId,
        name: 'edge-proxy',
        environment: 'production',
        isActive: true,
        owner: devOneId,
      });

    const initialStartedAt = new Date('2026-12-10T08:00:00.000Z');
    const doc = new Incident({
      _id: incidentId,
      title: 'Edge proxy 503 spikes',
      description: 'Upstream connection resets observed.',
      service: serviceId,
      reportedBy: devOneId,
      severity: 'high',
      status: 'open',
      startedAt: initialStartedAt,
    });
    const findOneAndUpdateCalls = [];
    attachAtomicStatusMock(doc, findOneAndUpdateCalls);

    Incident.findById = async () => new Incident(doc.toObject());
    IncidentTimeline.create = async (entry) => {
      const normalized = unwrapCreateDoc(entry);
      timelineCalls.push(normalized);
      return normalized;
    };
    AuditLog.create = async (entry) => {
      const normalized = unwrapCreateDoc(entry);
      auditCalls.push(normalized);
      return normalized;
    };

    // 1. open -> acknowledged (startedAt remains unchanged)
    const ackRes = await fetch(
      `${baseUrl}/api/incidents/${incidentId}/status`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${devOneToken}`,
        },
        body: JSON.stringify({
          status: 'acknowledged',
          message: 'On-call acknowledged page',
        }),
      }
    );
    const ackBody = await ackRes.json();
    assert.equal(ackRes.status, 200);
    assert.equal(ackBody.data.status, 'acknowledged');
    assert.equal(ackBody.data.startedAt, initialStartedAt.toISOString());

    // 2. acknowledged -> investigating (startedAt remains unchanged)
    const invRes = await fetch(
      `${baseUrl}/api/incidents/${incidentId}/status`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${devOneToken}`,
        },
        body: JSON.stringify({ status: 'investigating' }),
      }
    );
    const invBody = await invRes.json();
    assert.equal(invRes.status, 200);
    assert.equal(invBody.data.startedAt, initialStartedAt.toISOString());

    // 3. investigating -> resolved without resolutionSummary must fail with 400
    const missingSummaryRes = await fetch(
      `${baseUrl}/api/incidents/${incidentId}/status`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${devOneToken}`,
        },
        body: JSON.stringify({ status: 'resolved', resolutionSummary: '   ' }),
      }
    );
    assert.equal(missingSummaryRes.status, 400);

    // 4. investigating -> resolved sets resolvedAt and resolutionSummary, keeps startedAt unchanged
    const resolveRes = await fetch(
      `${baseUrl}/api/incidents/${incidentId}/status`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${devOneToken}`,
        },
        body: JSON.stringify({
          status: 'resolved',
          resolutionSummary: 'Increased upstream keepalive pool and rolled fix.',
        }),
      }
    );
    const resolveBody = await resolveRes.json();
    assert.equal(resolveRes.status, 200);
    assert.equal(resolveBody.data.status, 'resolved');
    assert.equal(resolveBody.data.startedAt, initialStartedAt.toISOString());
    assert.ok(resolveBody.data.resolvedAt);
    assert.equal(
      resolveBody.data.resolutionSummary,
      'Increased upstream keepalive pool and rolled fix.'
    );

    // 5. resolved -> open clears both resolvedAt and resolutionSummary while preserving timeline/audit history
    const reopenRes = await fetch(
      `${baseUrl}/api/incidents/${incidentId}/status`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${devOneToken}`,
        },
        body: JSON.stringify({ status: 'open', message: 'Errors recurred' }),
      }
    );
    const reopenBody = await reopenRes.json();
    assert.equal(reopenRes.status, 200);
    assert.equal(reopenBody.data.status, 'open');
    assert.equal(reopenBody.data.startedAt, initialStartedAt.toISOString());
    assert.equal(reopenBody.data.resolvedAt, null);
    assert.equal(reopenBody.data.resolutionSummary, '');

    // 6. open -> investigating -> resolved (sets new resolutionSummary and resolvedAt) -> closed
    const directInvRes = await fetch(
      `${baseUrl}/api/incidents/${incidentId}/status`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${devOneToken}`,
        },
        body: JSON.stringify({ status: 'investigating' }),
      }
    );
    assert.equal(directInvRes.status, 200);
    assert.equal(
      (await directInvRes.json()).data.startedAt,
      initialStartedAt.toISOString()
    );

    const reResolveRes = await fetch(
      `${baseUrl}/api/incidents/${incidentId}/status`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${devOneToken}`,
        },
        body: JSON.stringify({
          status: 'resolved',
          resolutionSummary: 'Verified permanently fixed.',
        }),
      }
    );
    const reResolveBody = await reResolveRes.json();
    assert.equal(reResolveRes.status, 200);
    assert.equal(reResolveBody.data.startedAt, initialStartedAt.toISOString());
    assert.ok(reResolveBody.data.resolvedAt);
    assert.equal(
      reResolveBody.data.resolutionSummary,
      'Verified permanently fixed.'
    );

    const closeRes = await fetch(
      `${baseUrl}/api/incidents/${incidentId}/status`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${devOneToken}`,
        },
        body: JSON.stringify({ status: 'closed' }),
      }
    );
    const closeBody = await closeRes.json();
    assert.equal(closeRes.status, 200);
    assert.equal(closeBody.data.status, 'closed');
    assert.equal(closeBody.data.startedAt, initialStartedAt.toISOString());

    const resolvedEvents = timelineCalls.filter(
      (entry) => entry.eventType === 'resolved'
    );
    const statusChangeEvents = timelineCalls.filter(
      (entry) => entry.eventType === 'status_change'
    );
    assert.equal(resolvedEvents.length, 2);
    assert.match(
      resolvedEvents[0].message,
      /Increased upstream keepalive pool and rolled fix\./
    );
    assert.match(resolvedEvents[1].message, /Verified permanently fixed\./);
    assert.equal(statusChangeEvents.length, 7);
    assert.equal(auditCalls.length, 7);
    assert.equal(
      auditCalls[2].metadata.resolutionSummary,
      'Increased upstream keepalive pool and rolled fix.'
    );
    assert.equal(
      auditCalls[5].metadata.resolutionSummary,
      'Verified permanently fixed.'
    );
    assert.equal(auditCalls.length, 7);
    assert.ok(
      auditCalls.every((entry) => entry.action === 'INCIDENT_STATUS_CHANGED')
    );
    assert.equal(findOneAndUpdateCalls.length, 7);
    assert.deepEqual(findOneAndUpdateCalls[0].filter, {
      _id: incidentId,
      status: 'open',
    });
    assert.equal(findOneAndUpdateCalls[0].options.new, true);
    assert.equal(findOneAndUpdateCalls[0].options.runValidators, true);
    assert.ok(findOneAndUpdateCalls[0].options.session);
    assert.deepEqual(findOneAndUpdateCalls[3].update.$set, {
      status: 'open',
      resolvedAt: null,
      resolutionSummary: '',
    });
    assert.deepEqual(findOneAndUpdateCalls[6].update.$set, {
      status: 'closed',
    });
    assert.ok(doc.resolvedAt instanceof Date);
    assert.equal(doc.resolutionSummary, 'Verified permanently fixed.');
  });

  it('rejects all invalid, repeated, and closed-state status transitions', async () => {
    const adminToken = signToken(usersById.get(String(adminId)));
    const serviceId = new mongoose.Types.ObjectId();

    Service.findById = async () =>
      new Service({
        _id: serviceId,
        name: 'svc',
        environment: 'production',
        isActive: true,
        owner: adminId,
      });

    const invalidCases = [
      ['open', 'open'],
      ['open', 'resolved'],
      ['open', 'closed'],
      ['acknowledged', 'open'],
      ['acknowledged', 'resolved'],
      ['acknowledged', 'closed'],
      ['investigating', 'open'],
      ['investigating', 'acknowledged'],
      ['investigating', 'closed'],
      ['resolved', 'acknowledged'],
      ['resolved', 'investigating'],
      ['closed', 'open'],
      ['closed', 'acknowledged'],
      ['closed', 'investigating'],
      ['closed', 'resolved'],
      ['closed', 'closed'],
    ];

    for (const [fromStatus, toStatus] of invalidCases) {
      const doc = new Incident({
        _id: new mongoose.Types.ObjectId(),
        title: 'Transition guard test',
        description: 'Testing invalid transition rejection.',
        service: serviceId,
        reportedBy: adminId,
        severity: 'medium',
        status: fromStatus,
      });
      Incident.findById = async () => doc;

      const res = await fetch(`${baseUrl}/api/incidents/${doc._id}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          status: toStatus,
          ...(toStatus === 'resolved'
            ? { resolutionSummary: 'Attempted skip' }
            : {}),
        }),
      });

      assert.equal(
        res.status,
        400,
        `Expected 400 for transition ${fromStatus} -> ${toStatus}`
      );
    }
  });

  it('POST /api/incidents/:id/comments adds comment timeline with JWT author and audit log', async () => {
    const devOneToken = signToken(usersById.get(String(devOneId)));
    const serviceId = new mongoose.Types.ObjectId();
    const incidentId = new mongoose.Types.ObjectId();
    const auditCalls = [];

    Service.findById = async () =>
      new Service({
        _id: serviceId,
        name: 'worker-api',
        environment: 'staging',
        isActive: true,
        owner: devOneId,
      });
    Incident.findById = async () =>
      new Incident({
        _id: incidentId,
        title: 'Worker memory leak',
        description: 'Memory usage rising over 85%.',
        service: serviceId,
        reportedBy: devOneId,
        severity: 'high',
        status: 'investigating',
      });
    IncidentTimeline.create = async (entry) => {
      const normalized = unwrapCreateDoc(entry);
      return new IncidentTimeline({
        _id: new mongoose.Types.ObjectId(),
        ...normalized,
        createdAt: new Date(),
      });
    };
    AuditLog.create = async (entry) => {
      const normalized = unwrapCreateDoc(entry);
      auditCalls.push(normalized);
      return normalized;
    };

    const emptyCommentRes = await fetch(
      `${baseUrl}/api/incidents/${incidentId}/comments`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${devOneToken}`,
        },
        body: JSON.stringify({ message: '   ' }),
      }
    );
    assert.equal(emptyCommentRes.status, 400);

    const res = await fetch(`${baseUrl}/api/incidents/${incidentId}/comments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${devOneToken}`,
      },
      body: JSON.stringify({ message: 'Captured heap snapshot for analysis.' }),
    });
    const body = await res.json();

    assert.equal(res.status, 201);
    assert.equal(body.data.eventType, 'comment');
    assert.equal(body.data.message, 'Captured heap snapshot for analysis.');
    assert.equal(body.data.author, String(devOneId));
    assert.equal(auditCalls.length, 1);
    assert.equal(auditCalls[0].action, 'INCIDENT_COMMENT_ADDED');
  });

  it('POST /api/incidents/:id/link-deployment links and replaces deployment on same service, rejects mismatched service, and audits', async () => {
    const adminToken = signToken(usersById.get(String(adminId)));
    const serviceId = new mongoose.Types.ObjectId();
    const otherServiceId = new mongoose.Types.ObjectId();
    const incidentId = new mongoose.Types.ObjectId();
    const oldDeploymentId = new mongoose.Types.ObjectId();
    const newDeploymentId = new mongoose.Types.ObjectId();
    const wrongDeploymentId = new mongoose.Types.ObjectId();
    const timelineCalls = [];
    const auditCalls = [];

    Service.findById = async () =>
      new Service({
        _id: serviceId,
        name: 'catalog-api',
        environment: 'production',
        isActive: true,
        owner: devOneId,
      });

    const doc = new Incident({
      _id: incidentId,
      title: 'Catalog search 500s',
      description: 'Search endpoint throwing null pointer errors.',
      service: serviceId,
      deployment: oldDeploymentId,
      reportedBy: adminId,
      severity: 'high',
      status: 'investigating',
    });

    Incident.findById = async () => new Incident(doc.toObject());
    attachAtomicStatusMock(doc);
    Deployment.findById = async (id) => {
      if (String(id) === String(newDeploymentId)) {
        return new Deployment({
          _id: newDeploymentId,
          service: serviceId,
          environment: 'production',
          version: 'v3.2.1',
          commitSha: '1234567',
          initiatedBy: adminId,
        });
      }
      if (String(id) === String(wrongDeploymentId)) {
        return new Deployment({
          _id: wrongDeploymentId,
          service: otherServiceId,
          environment: 'production',
          version: 'v9.9.9',
          commitSha: '7654321',
          initiatedBy: adminId,
        });
      }
      return null;
    };
    IncidentTimeline.create = async (entry) => {
      const normalized = unwrapCreateDoc(entry);
      timelineCalls.push(normalized);
      return normalized;
    };
    AuditLog.create = async (entry) => {
      const normalized = unwrapCreateDoc(entry);
      auditCalls.push(normalized);
      return normalized;
    };

    // Mismatched service -> 400
    const mismatchRes = await fetch(
      `${baseUrl}/api/incidents/${incidentId}/link-deployment`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ deploymentId: String(wrongDeploymentId) }),
      }
    );
    assert.equal(mismatchRes.status, 400);

    // Replacing existing deployment link on matching service -> 200
    const replaceRes = await fetch(
      `${baseUrl}/api/incidents/${incidentId}/link-deployment`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ deploymentId: String(newDeploymentId) }),
      }
    );
    const replaceBody = await replaceRes.json();

    assert.equal(replaceRes.status, 200);
    assert.equal(replaceBody.data.deployment, String(newDeploymentId));
    assert.equal(timelineCalls.length, 1);
    assert.equal(timelineCalls[0].eventType, 'deployment_linked');
    assert.equal(
      timelineCalls[0].metadata.previousDeploymentId,
      String(oldDeploymentId)
    );
    assert.equal(
      timelineCalls[0].metadata.deploymentId,
      String(newDeploymentId)
    );

    assert.equal(auditCalls.length, 1);
    assert.equal(auditCalls[0].action, 'INCIDENT_DEPLOYMENT_LINKED');
    assert.equal(
      auditCalls[0].metadata.previousDeploymentId,
      String(oldDeploymentId)
    );
    assert.equal(
      auditCalls[0].metadata.deploymentId,
      String(newDeploymentId)
    );
  });

  it('propagates audit log failures instead of silently swallowing them', async () => {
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
    Incident.create = async (payload) =>
      new Incident({
        _id: new mongoose.Types.ObjectId(),
        ...unwrapCreateDoc(payload),
      });
    IncidentTimeline.create = async (entry) => entry;
    AuditLog.create = async () => {
      throw new Error('Audit write failed');
    };

    const res = await fetch(`${baseUrl}/api/incidents`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        title: 'Audit failure test incident',
        description: 'Testing audit failure propagation.',
        service: String(serviceId),
        severity: 'low',
      }),
    });

    assert.equal(res.status, 500);
  });

  it('Developer can list and retrieve their own incidents (with pagination/filters) but cannot list or retrieve another Developer incidents', async () => {
    const devOneToken = signToken(usersById.get(String(devOneId)));
    const devTwoToken = signToken(usersById.get(String(devTwoId)));
    const devOneServiceId = new mongoose.Types.ObjectId();
    const devTwoServiceId = new mongoose.Types.ObjectId();
    const devOneIncidentId = new mongoose.Types.ObjectId();
    let capturedFilter = null;
    let capturedSort = null;
    let capturedSkip = null;
    let capturedLimit = null;

    // 1. Developer One lists their own incidents with pagination & filters
    Service.find = () => ({
      select: async () => [{ _id: devOneServiceId }],
    });
    Incident.countDocuments = async (filter) => {
      capturedFilter = filter;
      return 3;
    };
    Incident.find = () => ({
      sort: (sort) => {
        capturedSort = sort;
        return {
          skip: (skip) => {
            capturedSkip = skip;
            return {
              limit: async (limit) => {
                capturedLimit = limit;
                return [
                  new Incident({
                    _id: devOneIncidentId,
                    title: 'Dev One own service outage',
                    description: 'Timeout on upstream service.',
                    service: devOneServiceId,
                    reportedBy: devOneId,
                    severity: 'high',
                    status: 'open',
                  }),
                ];
              },
            };
          },
        };
      },
    });

    const ownListRes = await fetch(
      `${baseUrl}/api/incidents?page=2&limit=2&severity=high&status=open&search=timeout&sortBy=title&sortOrder=asc`,
      {
        headers: { Authorization: `Bearer ${devOneToken}` },
      }
    );
    const ownListBody = await ownListRes.json();

    assert.equal(ownListRes.status, 200);
    assert.equal(ownListBody.data.length, 1);
    assert.deepEqual(ownListBody.pagination, {
      total: 3,
      page: 2,
      limit: 2,
      pages: 2,
    });
    assert.deepEqual(
      capturedFilter.service.$in.map(String),
      [String(devOneServiceId)]
    );
    assert.equal(capturedFilter.severity, 'high');
    assert.equal(capturedFilter.status, 'open');
    assert.ok(Array.isArray(capturedFilter.$or));
    assert.deepEqual(capturedSort, { title: 1 });
    assert.equal(capturedSkip, 2);
    assert.equal(capturedLimit, 2);

    // 2. Developer Two cannot list Developer One's incidents (both general list & explicit service filter)
    Service.find = () => ({
      select: async () => [{ _id: devTwoServiceId }],
    });
    let devTwoFilter = null;
    Incident.countDocuments = async (filter) => {
      devTwoFilter = filter;
      return 0;
    };
    Incident.find = () => ({
      sort: () => ({
        skip: () => ({
          limit: async () => [],
        }),
      }),
    });

    const otherListRes = await fetch(`${baseUrl}/api/incidents`, {
      headers: { Authorization: `Bearer ${devTwoToken}` },
    });
    assert.equal(otherListRes.status, 200);
    assert.deepEqual(
      devTwoFilter.service.$in.map(String),
      [String(devTwoServiceId)]
    );

    let incidentQueriedForForbiddenFilter = false;
    Incident.countDocuments = async () => {
      incidentQueriedForForbiddenFilter = true;
      return 1;
    };
    const explicitOtherSvcRes = await fetch(
      `${baseUrl}/api/incidents?service=${devOneServiceId}`,
      {
        headers: { Authorization: `Bearer ${devTwoToken}` },
      }
    );
    const explicitOtherSvcBody = await explicitOtherSvcRes.json();
    assert.equal(explicitOtherSvcRes.status, 200);
    assert.deepEqual(explicitOtherSvcBody.data, []);
    assert.equal(explicitOtherSvcBody.pagination.total, 0);
    assert.equal(incidentQueriedForForbiddenFilter, false);

    // 3. Developer Two cannot retrieve Developer One's incident by ID (returns 404 without timeline)
    Incident.findById = async () =>
      new Incident({
        _id: devOneIncidentId,
        title: 'Dev One private service incident',
        description: 'Should not be disclosed to Dev Two.',
        service: devOneServiceId,
        reportedBy: devOneId,
        severity: 'high',
        status: 'open',
      });
    Service.findById = async () =>
      new Service({
        _id: devOneServiceId,
        name: 'dev-one-service',
        environment: 'production',
        isActive: true,
        owner: devOneId,
      });

    let timelineQueried = false;
    IncidentTimeline.find = () => {
      timelineQueried = true;
      return { sort: async () => [] };
    };

    const otherDetailRes = await fetch(
      `${baseUrl}/api/incidents/${devOneIncidentId}`,
      {
        headers: { Authorization: `Bearer ${devTwoToken}` },
      }
    );
    assert.equal(otherDetailRes.status, 404);
    assert.equal(timelineQueried, false);

    // Developer One CAN retrieve their own incident by ID
    const ownDetailRes = await fetch(
      `${baseUrl}/api/incidents/${devOneIncidentId}`,
      {
        headers: { Authorization: `Bearer ${devOneToken}` },
      }
    );
    assert.equal(ownDetailRes.status, 200);
    assert.equal(timelineQueried, true);
  });

  it('Admin and Viewer retain global read access across owners on list and detail endpoints', async () => {
    const adminToken = signToken(usersById.get(String(adminId)));
    const viewerToken = signToken(usersById.get(String(viewerId)));
    const devOneServiceId = new mongoose.Types.ObjectId();
    const devTwoServiceId = new mongoose.Types.ObjectId();
    const incidentOneId = new mongoose.Types.ObjectId();
    const incidentTwoId = new mongoose.Types.ObjectId();

    Incident.countDocuments = async () => 2;
    Incident.find = () => ({
      sort: () => ({
        skip: () => ({
          limit: async () => [
            new Incident({
              _id: incidentOneId,
              title: 'Service 1 outage',
              description: 'Owned by developer one.',
              service: devOneServiceId,
              reportedBy: devOneId,
              severity: 'high',
              status: 'open',
            }),
            new Incident({
              _id: incidentTwoId,
              title: 'Service 2 outage',
              description: 'Owned by developer two.',
              service: devTwoServiceId,
              reportedBy: devTwoId,
              severity: 'medium',
              status: 'acknowledged',
            }),
          ],
        }),
      }),
    });

    Incident.findById = async () =>
      new Incident({
        _id: incidentTwoId,
        title: 'Service 2 outage',
        description: 'Owned by developer two.',
        service: devTwoServiceId,
        reportedBy: devTwoId,
        severity: 'medium',
        status: 'acknowledged',
      });
    IncidentTimeline.find = () => ({
      sort: async () => [],
    });

    for (const token of [adminToken, viewerToken]) {
      const listRes = await fetch(`${baseUrl}/api/incidents`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const listBody = await listRes.json();
      assert.equal(listRes.status, 200);
      assert.equal(listBody.data.length, 2);

      const detailRes = await fetch(`${baseUrl}/api/incidents/${incidentTwoId}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const detailBody = await detailRes.json();
      assert.equal(detailRes.status, 200);
      assert.equal(detailBody.data.id, String(incidentTwoId));
    }
  });

  it('rejects client-supplied startedAt and resolvedAt on PATCH /api/incidents/:id/status', async () => {
    const adminToken = signToken(usersById.get(String(adminId)));
    const incidentId = new mongoose.Types.ObjectId();

    for (const badField of [
      { startedAt: new Date().toISOString() },
      { resolvedAt: new Date().toISOString() },
    ]) {
      const res = await fetch(`${baseUrl}/api/incidents/${incidentId}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          status: 'acknowledged',
          ...badField,
        }),
      });
      assert.equal(res.status, 400);
    }
  });

  it('caps incident timeline retrieval on GET /api/incidents/:id at MAX_TIMELINE_ENTRIES (100)', async () => {
    const adminToken = signToken(usersById.get(String(adminId)));
    const incidentId = new mongoose.Types.ObjectId();
    const serviceId = new mongoose.Types.ObjectId();
    let capturedSort = null;
    let capturedLimit = null;

    Incident.findById = async () =>
      new Incident({
        _id: incidentId,
        title: 'Large timeline incident',
        description: 'Testing timeline query result cap.',
        service: serviceId,
        reportedBy: adminId,
        severity: 'medium',
        status: 'open',
      });

    IncidentTimeline.find = () => ({
      sort: (sortObj) => {
        capturedSort = sortObj;
        return {
          limit: async (limitVal) => {
            capturedLimit = limitVal;
            return [];
          },
        };
      },
    });

    const res = await fetch(`${baseUrl}/api/incidents/${incidentId}`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.deepEqual(capturedSort, { createdAt: 1 });
    assert.equal(capturedLimit, 100);
    assert.deepEqual(body.data.timeline, []);
  });

  it('rejects repeated same-status transitions (acknowledged, investigating, resolved) with 400 and no mutation, timeline, or audit event', async () => {
    const adminToken = signToken(usersById.get(String(adminId)));
    const serviceId = new mongoose.Types.ObjectId();

    Service.findById = async () =>
      new Service({
        _id: serviceId,
        name: 'svc',
        environment: 'production',
        isActive: true,
        owner: adminId,
      });

    for (const status of ['acknowledged', 'investigating', 'resolved']) {
      let saved = false;
      let conditionalUpdateCalled = false;
      const timelineCalls = [];
      const auditCalls = [];

      const doc = new Incident({
        _id: new mongoose.Types.ObjectId(),
        title: 'Repeated status transition test',
        description: 'Ensuring repeated status does not mutate or audit.',
        service: serviceId,
        reportedBy: adminId,
        severity: 'high',
        status,
        ...(status === 'resolved'
          ? {
              resolvedAt: new Date(),
              resolutionSummary: 'Already resolved earlier.',
            }
          : {}),
      });
      doc.save = async () => {
        saved = true;
        return doc;
      };
      Incident.findOneAndUpdate = async () => {
        conditionalUpdateCalled = true;
        return null;
      };

      Incident.findById = async () => doc;
      IncidentTimeline.create = async (entry) => {
        timelineCalls.push(entry);
        return entry;
      };
      AuditLog.create = async (entry) => {
        auditCalls.push(entry);
        return entry;
      };

      const res = await fetch(`${baseUrl}/api/incidents/${doc._id}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          status,
          ...(status === 'resolved'
            ? { resolutionSummary: 'Attempting repeated resolve' }
            : {}),
        }),
      });
      const body = await res.json();

      assert.equal(
        res.status,
        400,
        `Expected 400 for repeated transition ${status} -> ${status}`
      );
      assert.equal(body.success, false);
      assert.equal(doc.status, status);
      assert.equal(saved, false);
      assert.equal(conditionalUpdateCalled, false);
      assert.equal(timelineCalls.length, 0);
      assert.equal(auditCalls.length, 0);
    }
  });

  it('allows Admin assignment, Admin/owner Developer unassignment, and rejects invalid PATCH assignee targets', async () => {
    const adminToken = signToken(usersById.get(String(adminId)));
    const devOneToken = signToken(usersById.get(String(devOneId)));
    const serviceId = new mongoose.Types.ObjectId();

    Service.findById = async () =>
      new Service({
        _id: serviceId,
        name: 'billing-api',
        environment: 'production',
        isActive: true,
        owner: devOneId,
      });

    const timelineCalls = [];
    const auditCalls = [];
    let savedCount = 0;

    const doc = new Incident({
      _id: new mongoose.Types.ObjectId(),
      title: 'Billing timeout incident',
      description: 'Investigating timeouts on billing charge endpoint.',
      service: serviceId,
      reportedBy: adminId,
      assignedTo: null,
      severity: 'high',
      status: 'open',
    });

    Incident.findById = async () => new Incident(doc.toObject());
    attachAtomicStatusMock(doc, [], () => {
      savedCount += 1;
    });
    IncidentTimeline.create = async (entry) => {
      const normalized = unwrapCreateDoc(entry);
      timelineCalls.push(normalized);
      return normalized;
    };
    AuditLog.create = async (entry) => {
      const normalized = unwrapCreateDoc(entry);
      auditCalls.push(normalized);
      return normalized;
    };

    // 1. Admin assigns to active Developer -> 200 + timeline + audit
    const adminAssignRes = await fetch(`${baseUrl}/api/incidents/${doc._id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ assignedTo: String(devTwoId) }),
    });
    const adminAssignBody = await adminAssignRes.json();

    assert.equal(adminAssignRes.status, 200);
    assert.equal(adminAssignBody.data.assignedTo, String(devTwoId));
    assert.equal(savedCount, 1);
    assert.equal(timelineCalls.length, 1);
    assert.equal(timelineCalls[0].eventType, 'assignment');
    assert.equal(timelineCalls[0].metadata.previousAssignedTo, null);
    assert.equal(timelineCalls[0].metadata.newAssignedTo, String(devTwoId));
    assert.equal(auditCalls.length, 1);
    assert.equal(auditCalls[0].action, 'INCIDENT_UPDATED');

    // 2. Submitting unchanged assignee does NOT emit a duplicate assignment timeline
    const unchangedRes = await fetch(`${baseUrl}/api/incidents/${doc._id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        assignedTo: String(devTwoId),
        title: 'Billing timeout incident updated',
      }),
    });
    assert.equal(unchangedRes.status, 200);
    assert.equal(savedCount, 2);
    assert.equal(timelineCalls.length, 1);
    assert.equal(auditCalls.length, 2);

    // 3. Admin unassigns via assignedTo: null -> 200 + assignment timeline
    const adminUnassignRes = await fetch(
      `${baseUrl}/api/incidents/${doc._id}`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ assignedTo: null }),
      }
    );
    const adminUnassignBody = await adminUnassignRes.json();

    assert.equal(adminUnassignRes.status, 200);
    assert.equal(adminUnassignBody.data.assignedTo, null);
    assert.equal(savedCount, 3);
    assert.equal(timelineCalls.length, 2);
    assert.equal(timelineCalls[1].eventType, 'assignment');
    assert.equal(timelineCalls[1].message, 'Incident unassigned');
    assert.equal(timelineCalls[1].metadata.previousAssignedTo, String(devTwoId));
    assert.equal(timelineCalls[1].metadata.newAssignedTo, null);

    // 4. Owning Developer assigns self, then unassigns via assignedTo: null -> 200
    doc.assignedTo = devOneId;
    const ownerUnassignRes = await fetch(
      `${baseUrl}/api/incidents/${doc._id}`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${devOneToken}`,
        },
        body: JSON.stringify({ assignedTo: null }),
      }
    );
    const ownerUnassignBody = await ownerUnassignRes.json();

    assert.equal(ownerUnassignRes.status, 200);
    assert.equal(ownerUnassignBody.data.assignedTo, null);
    assert.equal(savedCount, 4);
    assert.equal(timelineCalls.length, 3);
    assert.equal(timelineCalls[2].eventType, 'assignment');
    assert.equal(timelineCalls[2].metadata.previousAssignedTo, String(devOneId));
    assert.equal(timelineCalls[2].metadata.newAssignedTo, null);

    // 5. Rejects inactive Developer (400), non-Developer Admin/Viewer (400), and missing user (404)
    const invalidTargets = [
      { targetId: String(inactiveDevId), expectedStatus: 400 },
      { targetId: String(adminId), expectedStatus: 400 },
      { targetId: String(viewerId), expectedStatus: 400 },
      { targetId: String(new mongoose.Types.ObjectId()), expectedStatus: 404 },
    ];

    for (const testCase of invalidTargets) {
      const res = await fetch(`${baseUrl}/api/incidents/${doc._id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ assignedTo: testCase.targetId }),
      });
      const body = await res.json();

      assert.equal(res.status, testCase.expectedStatus);
      assert.equal(body.success, false);
    }

    assert.equal(savedCount, 4);
    assert.equal(timelineCalls.length, 3);
  });

  it('prevents lost updates on competing open -> acknowledged and open -> investigating transitions with 409', async () => {
    const devOneToken = signToken(usersById.get(String(devOneId)));
    const serviceId = new mongoose.Types.ObjectId();
    const incidentId = new mongoose.Types.ObjectId();
    const timelineCalls = [];
    const auditCalls = [];
    const capturedUpdates = [];

    Service.findById = async () =>
      new Service({
        _id: serviceId,
        name: 'edge-api',
        environment: 'production',
        isActive: true,
        owner: devOneId,
      });

    const doc = new Incident({
      _id: incidentId,
      title: 'Concurrent open transition test',
      description: 'Verifying atomic conditional update prevents overwrite.',
      service: serviceId,
      reportedBy: devOneId,
      severity: 'high',
      status: 'open',
      startedAt: new Date('2026-12-10T08:00:00.000Z'),
    });

    // Barrier ensures both concurrent requests read `open` before either updates.
    let releaseReads;
    const bothReadPromise = new Promise((resolve) => {
      releaseReads = resolve;
    });
    let readCount = 0;

    Incident.findById = async () => {
      const snapshot = new Incident(doc.toObject());
      readCount += 1;
      if (readCount === 2) {
        releaseReads();
      }
      await bothReadPromise;
      return snapshot;
    };

    attachAtomicStatusMock(doc, capturedUpdates);

    IncidentTimeline.create = async (entry) => {
      const normalized = unwrapCreateDoc(entry);
      timelineCalls.push(normalized);
      return normalized;
    };
    AuditLog.create = async (entry) => {
      const normalized = unwrapCreateDoc(entry);
      auditCalls.push(normalized);
      return normalized;
    };

    const [ackRes, invRes] = await Promise.all([
      fetch(`${baseUrl}/api/incidents/${incidentId}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${devOneToken}`,
        },
        body: JSON.stringify({ status: 'acknowledged' }),
      }),
      fetch(`${baseUrl}/api/incidents/${incidentId}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${devOneToken}`,
        },
        body: JSON.stringify({ status: 'investigating' }),
      }),
    ]);

    const ackBody = await ackRes.json();
    const invBody = await invRes.json();
    const results = [
      { status: ackRes.status, body: ackBody, target: 'acknowledged' },
      { status: invRes.status, body: invBody, target: 'investigating' },
    ];

    const winner = results.find((r) => r.status === 200);
    const loser = results.find((r) => r.status === 409);

    assert.ok(winner, 'Expected one request to succeed with 200');
    assert.ok(loser, 'Expected competing stale request to fail with 409');
    assert.equal(loser.body.success, false);
    assert.match(
      loser.body.message,
      /Incident status was updated by another request/i
    );
    assert.equal(doc.status, winner.target);
    assert.equal(winner.body.data.status, winner.target);

    assert.equal(capturedUpdates.length, 2);
    for (const call of capturedUpdates) {
      assert.deepEqual(call.filter, { _id: incidentId, status: 'open' });
      assert.equal(call.options.new, true);
      assert.equal(call.options.runValidators, true);
      assert.ok(call.options.session);
    }

    assert.equal(timelineCalls.length, 1);
    assert.equal(timelineCalls[0].previousStatus, 'open');
    assert.equal(timelineCalls[0].newStatus, winner.target);
    assert.equal(auditCalls.length, 1);
    assert.equal(auditCalls[0].metadata.newStatus, winner.target);
  });

  it('prevents stale resolved -> open from reopening a closed incident or erasing resolution data on concurrent resolved -> closed', async () => {
    const adminToken = signToken(usersById.get(String(adminId)));
    const serviceId = new mongoose.Types.ObjectId();
    const incidentId = new mongoose.Types.ObjectId();
    const existingResolvedAt = new Date('2026-12-10T09:00:00.000Z');
    const existingSummary = 'Mitigated memory leak and verified stability.';
    const timelineCalls = [];
    const auditCalls = [];
    const capturedUpdates = [];

    Service.findById = async () =>
      new Service({
        _id: serviceId,
        name: 'payments-api',
        environment: 'production',
        isActive: true,
        owner: adminId,
      });

    const doc = new Incident({
      _id: incidentId,
      title: 'Concurrent close vs reopen test',
      description: 'Testing terminal closed protection under race.',
      service: serviceId,
      reportedBy: adminId,
      severity: 'critical',
      status: 'resolved',
      startedAt: new Date('2026-12-10T08:00:00.000Z'),
      resolvedAt: existingResolvedAt,
      resolutionSummary: existingSummary,
    });

    let releaseReads;
    const bothReadPromise = new Promise((resolve) => {
      releaseReads = resolve;
    });
    let readCount = 0;

    Incident.findById = async () => {
      const snapshot = new Incident(doc.toObject());
      const myOrder = ++readCount;
      if (myOrder === 2) {
        releaseReads();
      }
      await bothReadPromise;
      // Ensure the second caller (`open`) executes update slightly after `close`
      // so `resolved -> closed` deterministically commits first while `open` holds stale `resolved`.
      if (myOrder === 2) {
        await new Promise((resolve) => setTimeout(resolve, 15));
      }
      return snapshot;
    };

    attachAtomicStatusMock(doc, capturedUpdates);

    IncidentTimeline.create = async (entry) => {
      const normalized = unwrapCreateDoc(entry);
      timelineCalls.push(normalized);
      return normalized;
    };
    AuditLog.create = async (entry) => {
      const normalized = unwrapCreateDoc(entry);
      auditCalls.push(normalized);
      return normalized;
    };

    const [closeRes, reopenRes] = await Promise.all([
      fetch(`${baseUrl}/api/incidents/${incidentId}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ status: 'closed' }),
      }),
      fetch(`${baseUrl}/api/incidents/${incidentId}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ status: 'open' }),
      }),
    ]);

    const closeBody = await closeRes.json();
    const reopenBody = await reopenRes.json();

    assert.equal(closeRes.status, 200);
    assert.equal(closeBody.data.status, 'closed');
    assert.equal(reopenRes.status, 409);
    assert.equal(reopenBody.success, false);

    assert.equal(doc.status, 'closed');
    assert.equal(
      doc.resolvedAt.toISOString(),
      existingResolvedAt.toISOString()
    );
    assert.equal(doc.resolutionSummary, existingSummary);

    assert.equal(capturedUpdates.length, 2);
    assert.deepEqual(capturedUpdates[0].filter, {
      _id: incidentId,
      status: 'resolved',
    });
    assert.deepEqual(capturedUpdates[0].update.$set, { status: 'closed' });
    assert.deepEqual(capturedUpdates[1].filter, {
      _id: incidentId,
      status: 'resolved',
    });
    assert.deepEqual(capturedUpdates[1].update.$set, {
      status: 'open',
      resolvedAt: null,
      resolutionSummary: '',
    });

    assert.equal(timelineCalls.length, 1);
    assert.equal(timelineCalls[0].newStatus, 'closed');
    assert.equal(auditCalls.length, 1);
    assert.equal(auditCalls[0].metadata.newStatus, 'closed');
  });

  it('rejects duplicate concurrent investigating -> resolved transitions with 409 and avoids duplicate timeline/audit entries', async () => {
    const devOneToken = signToken(usersById.get(String(devOneId)));
    const serviceId = new mongoose.Types.ObjectId();
    const incidentId = new mongoose.Types.ObjectId();
    const timelineCalls = [];
    const auditCalls = [];
    const capturedUpdates = [];

    Service.findById = async () =>
      new Service({
        _id: serviceId,
        name: 'auth-api',
        environment: 'staging',
        isActive: true,
        owner: devOneId,
      });

    const doc = new Incident({
      _id: incidentId,
      title: 'Concurrent identical resolve test',
      description: 'Testing duplicate resolve race protection.',
      service: serviceId,
      reportedBy: devOneId,
      severity: 'medium',
      status: 'investigating',
      startedAt: new Date('2026-12-10T08:00:00.000Z'),
    });

    let releaseReads;
    const bothReadPromise = new Promise((resolve) => {
      releaseReads = resolve;
    });
    let readCount = 0;

    Incident.findById = async () => {
      const snapshot = new Incident(doc.toObject());
      readCount += 1;
      if (readCount === 2) {
        releaseReads();
      }
      await bothReadPromise;
      return snapshot;
    };

    attachAtomicStatusMock(doc, capturedUpdates);

    IncidentTimeline.create = async (entry) => {
      const normalized = unwrapCreateDoc(entry);
      timelineCalls.push(normalized);
      return normalized;
    };
    AuditLog.create = async (entry) => {
      const normalized = unwrapCreateDoc(entry);
      auditCalls.push(normalized);
      return normalized;
    };

    const [resOne, resTwo] = await Promise.all([
      fetch(`${baseUrl}/api/incidents/${incidentId}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${devOneToken}`,
        },
        body: JSON.stringify({
          status: 'resolved',
          resolutionSummary: 'First resolution summary.',
        }),
      }),
      fetch(`${baseUrl}/api/incidents/${incidentId}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${devOneToken}`,
        },
        body: JSON.stringify({
          status: 'resolved',
          resolutionSummary: 'Second resolution summary.',
        }),
      }),
    ]);

    const bodyOne = await resOne.json();
    const bodyTwo = await resTwo.json();
    const outcomes = [
      { status: resOne.status, body: bodyOne },
      { status: resTwo.status, body: bodyTwo },
    ];

    const winner = outcomes.find((o) => o.status === 200);
    const loser = outcomes.find((o) => o.status === 409);

    assert.ok(winner);
    assert.ok(loser);
    assert.equal(doc.status, 'resolved');
    assert.equal(doc.resolutionSummary, winner.body.data.resolutionSummary);
    assert.equal(capturedUpdates.length, 2);
    assert.equal(timelineCalls.length, 2); // 1 status_change + 1 resolved
    assert.equal(
      timelineCalls.filter((entry) => entry.eventType === 'status_change')
        .length,
      1
    );
    assert.equal(
      timelineCalls.filter((entry) => entry.eventType === 'resolved').length,
      1
    );
    assert.equal(auditCalls.length, 1);
  });

  it('rejects resolving an incident when resolvedAt would precede startedAt without executing conditional update', async () => {
    const adminToken = signToken(usersById.get(String(adminId)));
    const serviceId = new mongoose.Types.ObjectId();
    const incidentId = new mongoose.Types.ObjectId();
    let conditionalUpdateCalled = false;
    const timelineCalls = [];
    const auditCalls = [];

    Service.findById = async () =>
      new Service({
        _id: serviceId,
        name: 'clock-skew-svc',
        environment: 'production',
        isActive: true,
        owner: adminId,
      });

    Incident.findById = async () =>
      new Incident({
        _id: incidentId,
        title: 'Future startedAt incident',
        description: 'Testing resolvedAt >= startedAt check on query update.',
        service: serviceId,
        reportedBy: adminId,
        severity: 'low',
        status: 'investigating',
        startedAt: new Date(Date.now() + 60 * 60 * 1000),
      });

    Incident.findOneAndUpdate = async () => {
      conditionalUpdateCalled = true;
      return null;
    };
    IncidentTimeline.create = async (entry) => {
      const normalized = unwrapCreateDoc(entry);
      timelineCalls.push(normalized);
      return normalized;
    };
    AuditLog.create = async (entry) => {
      const normalized = unwrapCreateDoc(entry);
      auditCalls.push(normalized);
      return normalized;
    };

    const res = await fetch(`${baseUrl}/api/incidents/${incidentId}/status`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        status: 'resolved',
        resolutionSummary: 'Attempting resolve before startedAt.',
      }),
    });
    const body = await res.json();

    assert.equal(res.status, 400);
    assert.equal(body.success, false);
    assert.equal(body.errors?.[0]?.field, 'resolvedAt');
    assert.equal(conditionalUpdateCalled, false);
    assert.equal(timelineCalls.length, 0);
    assert.equal(auditCalls.length, 0);
  });

  it('commits once and shares one transaction session across all writes for all 5 incident workflows', async () => {
    const adminToken = signToken(usersById.get(String(adminId)));
    const serviceId = new mongoose.Types.ObjectId();
    const deploymentId = new mongoose.Types.ObjectId();
    const incidentId = new mongoose.Types.ObjectId();

    Service.findById = async () =>
      new Service({
        _id: serviceId,
        name: 'tx-happy-svc',
        environment: 'production',
        isActive: true,
        owner: adminId,
      });
    Deployment.findById = async () =>
      new Deployment({
        _id: deploymentId,
        service: serviceId,
        environment: 'production',
        version: 'v1.2.3',
        commitSha: '1234567',
        initiatedBy: adminId,
      });

    const doc = new Incident({
      _id: incidentId,
      title: 'Transactional happy path incident',
      description: 'Testing session forwarding and commit lifecycle.',
      service: serviceId,
      reportedBy: adminId,
      severity: 'medium',
      status: 'open',
      startedAt: new Date('2026-12-10T08:00:00.000Z'),
    });

    const tracker = {
      sessions: [],
      startCalls: 0,
      commitCalls: 0,
      abortCalls: 0,
      endCalls: 0,
    };
    let capturedSessions = [];

    mongoose.startSession = async () => createMockSession(tracker);
    Incident.findById = async () => new Incident(doc.toObject());
    Incident.create = async (payload, opts) => {
      assert.ok(Array.isArray(payload));
      capturedSessions.push(opts?.session);
      return [new Incident({ _id: incidentId, ...payload[0] })];
    };
    attachAtomicStatusMock(doc, [], (opts) => {
      capturedSessions.push(opts?.session);
    });
    IncidentTimeline.create = async (payload, opts) => {
      assert.ok(Array.isArray(payload));
      capturedSessions.push(opts?.session);
      return [
        new IncidentTimeline({
          _id: new mongoose.Types.ObjectId(),
          ...payload[0],
        }),
      ];
    };
    AuditLog.create = async (payload, opts) => {
      assert.ok(Array.isArray(payload));
      capturedSessions.push(opts?.session);
      return payload;
    };

    const requestFactories = [
      () =>
        fetch(`${baseUrl}/api/incidents`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({
            title: 'Transactional happy path incident',
            description: 'Testing session forwarding and commit lifecycle.',
            service: String(serviceId),
            severity: 'medium',
          }),
        }),
      () =>
        fetch(`${baseUrl}/api/incidents/${incidentId}`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({ severity: 'high' }),
        }),
      () =>
        fetch(`${baseUrl}/api/incidents/${incidentId}/status`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({ status: 'acknowledged' }),
        }),
      () =>
        fetch(`${baseUrl}/api/incidents/${incidentId}/link-deployment`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({ deploymentId: String(deploymentId) }),
        }),
      () =>
        fetch(`${baseUrl}/api/incidents/${incidentId}/comments`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({ message: 'Transactional comment.' }),
        }),
    ];

    for (let i = 0; i < requestFactories.length; i += 1) {
      capturedSessions = [];
      const res = await requestFactories[i]();
      assert.ok(res.status === 200 || res.status === 201);

      const session = tracker.sessions[i];
      assert.ok(session);
      assert.equal(session.startCalls, 1);
      assert.equal(session.commitCalls, 1);
      assert.equal(session.abortCalls, 0);
      assert.equal(session.endCalls, 1);
      assert.ok(capturedSessions.length >= 2);
      assert.ok(
        capturedSessions.every((s) => s === session),
        'Expected all writes in operation to share exact session'
      );
    }

    assert.equal(tracker.startCalls, 5);
    assert.equal(tracker.commitCalls, 5);
    assert.equal(tracker.abortCalls, 0);
    assert.equal(tracker.endCalls, 5);
  });

  it('aborts and rolls back createIncident transaction when IncidentTimeline write fails', async () => {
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
    let auditCalled = false;

    Service.findById = async () =>
      new Service({
        _id: serviceId,
        name: 'tx-create-rollback',
        environment: 'production',
        isActive: true,
        owner: adminId,
      });
    mongoose.startSession = async () => createMockSession(tracker);
    Incident.create = async (payload, opts) => {
      seenSessions.push(opts?.session);
      return [
        new Incident({ _id: new mongoose.Types.ObjectId(), ...payload[0] }),
      ];
    };
    IncidentTimeline.create = async (_payload, opts) => {
      seenSessions.push(opts?.session);
      throw new Error('Timeline insert failed');
    };
    AuditLog.create = async () => {
      auditCalled = true;
      return [];
    };

    const res = await fetch(`${baseUrl}/api/incidents`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        title: 'Create rollback test',
        description: 'Timeline write fails after Incident.create.',
        service: String(serviceId),
        severity: 'high',
      }),
    });

    assert.equal(res.status, 500);
    assert.equal(auditCalled, false);
    assert.equal(tracker.sessions.length, 1);
    assert.equal(tracker.startCalls, 1);
    assert.equal(tracker.commitCalls, 0);
    assert.equal(tracker.abortCalls, 1);
    assert.equal(tracker.endCalls, 1);
    assert.equal(seenSessions.length, 2);
    assert.ok(seenSessions.every((s) => s === tracker.sessions[0]));
  });

  it('aborts and rolls back updateIncident transaction when IncidentTimeline write fails', async () => {
    const adminToken = signToken(usersById.get(String(adminId)));
    const serviceId = new mongoose.Types.ObjectId();
    const incidentId = new mongoose.Types.ObjectId();
    const tracker = {
      sessions: [],
      startCalls: 0,
      commitCalls: 0,
      abortCalls: 0,
      endCalls: 0,
    };
    const seenSessions = [];
    let auditCalled = false;

    Service.findById = async () =>
      new Service({
        _id: serviceId,
        name: 'tx-update-rollback',
        environment: 'production',
        isActive: true,
        owner: adminId,
      });
    mongoose.startSession = async () => createMockSession(tracker);

    const updateRollbackDoc = new Incident({
      _id: incidentId,
      title: 'Update rollback test',
      description: 'Testing rollback on timeline failure in updateIncident.',
      service: serviceId,
      reportedBy: adminId,
      severity: 'low',
      status: 'open',
    });
    Incident.findById = async () => new Incident(updateRollbackDoc.toObject());
    attachAtomicStatusMock(updateRollbackDoc, [], (opts) => {
      seenSessions.push(opts?.session);
    });
    IncidentTimeline.create = async (_payload, opts) => {
      seenSessions.push(opts?.session);
      throw new Error('Severity timeline write failed');
    };
    AuditLog.create = async () => {
      auditCalled = true;
      return [];
    };

    const res = await fetch(`${baseUrl}/api/incidents/${incidentId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ severity: 'critical' }),
    });

    assert.equal(res.status, 500);
    assert.equal(auditCalled, false);
    assert.equal(tracker.startCalls, 1);
    assert.equal(tracker.commitCalls, 0);
    assert.equal(tracker.abortCalls, 1);
    assert.equal(tracker.endCalls, 1);
    assert.equal(seenSessions.length, 2);
    assert.ok(seenSessions.every((s) => s === tracker.sessions[0]));
  });

  it('aborts updateIncidentStatus on timeline or audit failure, and aborts without timeline/audit writes on 409 stale status', async () => {
    const adminToken = signToken(usersById.get(String(adminId)));
    const serviceId = new mongoose.Types.ObjectId();
    const incidentId = new mongoose.Types.ObjectId();

    Service.findById = async () =>
      new Service({
        _id: serviceId,
        name: 'tx-status-rollback',
        environment: 'production',
        isActive: true,
        owner: adminId,
      });

    // 1. Timeline failure after atomic status update succeeds -> abort
    {
      const tracker = {
        sessions: [],
        startCalls: 0,
        commitCalls: 0,
        abortCalls: 0,
        endCalls: 0,
      };
      const seenSessions = [];
      let auditCalled = false;

      mongoose.startSession = async () => createMockSession(tracker);
      Incident.findById = async () =>
        new Incident({
          _id: incidentId,
          title: 'Status timeline fail test',
          description: 'Aborting status change when timeline insert fails.',
          service: serviceId,
          reportedBy: adminId,
          severity: 'medium',
          status: 'open',
        });
      Incident.findOneAndUpdate = async (_filter, update, opts) => {
        seenSessions.push(opts?.session);
        return new Incident({
          _id: incidentId,
          title: 'Status timeline fail test',
          description: 'Aborting status change when timeline insert fails.',
          service: serviceId,
          reportedBy: adminId,
          severity: 'medium',
          status: update.$set.status,
        });
      };
      IncidentTimeline.create = async (_payload, opts) => {
        seenSessions.push(opts?.session);
        throw new Error('Status timeline failed');
      };
      AuditLog.create = async () => {
        auditCalled = true;
        return [];
      };

      const res = await fetch(`${baseUrl}/api/incidents/${incidentId}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ status: 'acknowledged' }),
      });

      assert.equal(res.status, 500);
      assert.equal(auditCalled, false);
      assert.equal(tracker.commitCalls, 0);
      assert.equal(tracker.abortCalls, 1);
      assert.equal(tracker.endCalls, 1);
      assert.equal(seenSessions.length, 2);
      assert.ok(seenSessions.every((s) => s === tracker.sessions[0]));
    }

    // 2. Audit failure after status + timeline succeed -> abort
    {
      const tracker = {
        sessions: [],
        startCalls: 0,
        commitCalls: 0,
        abortCalls: 0,
        endCalls: 0,
      };
      const seenSessions = [];

      mongoose.startSession = async () => createMockSession(tracker);
      Incident.findById = async () =>
        new Incident({
          _id: incidentId,
          title: 'Status audit fail test',
          description: 'Aborting status change when audit insert fails.',
          service: serviceId,
          reportedBy: adminId,
          severity: 'medium',
          status: 'open',
        });
      Incident.findOneAndUpdate = async (_filter, update, opts) => {
        seenSessions.push(opts?.session);
        return new Incident({
          _id: incidentId,
          title: 'Status audit fail test',
          description: 'Aborting status change when audit insert fails.',
          service: serviceId,
          reportedBy: adminId,
          severity: 'medium',
          status: update.$set.status,
        });
      };
      IncidentTimeline.create = async (payload, opts) => {
        seenSessions.push(opts?.session);
        return payload;
      };
      AuditLog.create = async (_payload, opts) => {
        seenSessions.push(opts?.session);
        throw new Error('Status audit failed');
      };

      const res = await fetch(`${baseUrl}/api/incidents/${incidentId}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ status: 'investigating' }),
      });

      assert.equal(res.status, 500);
      assert.equal(tracker.commitCalls, 0);
      assert.equal(tracker.abortCalls, 1);
      assert.equal(tracker.endCalls, 1);
      assert.equal(seenSessions.length, 3);
      assert.ok(seenSessions.every((s) => s === tracker.sessions[0]));
    }

    // 3. Stale conditional status update returns null -> 409, abort, zero timeline/audit writes
    {
      const tracker = {
        sessions: [],
        startCalls: 0,
        commitCalls: 0,
        abortCalls: 0,
        endCalls: 0,
      };
      let timelineCalled = false;
      let auditCalled = false;

      mongoose.startSession = async () => createMockSession(tracker);
      Incident.findById = async () =>
        new Incident({
          _id: incidentId,
          title: 'Stale status inside tx test',
          description: 'Ensuring 409 aborts transaction without side writes.',
          service: serviceId,
          reportedBy: adminId,
          severity: 'medium',
          status: 'open',
        });
      Incident.findOneAndUpdate = async (_filter, _update, opts) => {
        assert.equal(opts?.session, tracker.sessions[0]);
        return null;
      };
      IncidentTimeline.create = async () => {
        timelineCalled = true;
        return [];
      };
      AuditLog.create = async () => {
        auditCalled = true;
        return [];
      };

      const res = await fetch(`${baseUrl}/api/incidents/${incidentId}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ status: 'acknowledged' }),
      });

      assert.equal(res.status, 409);
      assert.equal(timelineCalled, false);
      assert.equal(auditCalled, false);
      assert.equal(tracker.commitCalls, 0);
      assert.equal(tracker.abortCalls, 1);
      assert.equal(tracker.endCalls, 1);
    }
  });

  it('aborts linkDeploymentToIncident on timeline or audit failure with same session', async () => {
    const adminToken = signToken(usersById.get(String(adminId)));
    const serviceId = new mongoose.Types.ObjectId();
    const deploymentId = new mongoose.Types.ObjectId();
    const incidentId = new mongoose.Types.ObjectId();

    Service.findById = async () =>
      new Service({
        _id: serviceId,
        name: 'tx-link-rollback',
        environment: 'production',
        isActive: true,
        owner: adminId,
      });
    Deployment.findById = async () =>
      new Deployment({
        _id: deploymentId,
        service: serviceId,
        environment: 'production',
        version: 'v4.0.0',
        commitSha: 'abcdef1',
        initiatedBy: adminId,
      });

    // 1. Timeline write fails
    {
      const tracker = {
        sessions: [],
        startCalls: 0,
        commitCalls: 0,
        abortCalls: 0,
        endCalls: 0,
      };
      const seenSessions = [];
      let auditCalled = false;

      mongoose.startSession = async () => createMockSession(tracker);
      const linkTimelineFailDoc = new Incident({
        _id: incidentId,
        title: 'Link timeline fail',
        description: 'Rollback deployment link on timeline failure.',
        service: serviceId,
        reportedBy: adminId,
        severity: 'medium',
        status: 'open',
      });
      Incident.findById = async () =>
        new Incident(linkTimelineFailDoc.toObject());
      attachAtomicStatusMock(linkTimelineFailDoc, [], (opts) => {
        seenSessions.push(opts?.session);
      });
      IncidentTimeline.create = async (_payload, opts) => {
        seenSessions.push(opts?.session);
        throw new Error('Link timeline failed');
      };
      AuditLog.create = async () => {
        auditCalled = true;
        return [];
      };

      const res = await fetch(
        `${baseUrl}/api/incidents/${incidentId}/link-deployment`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({ deploymentId: String(deploymentId) }),
        }
      );

      assert.equal(res.status, 500);
      assert.equal(auditCalled, false);
      assert.equal(tracker.commitCalls, 0);
      assert.equal(tracker.abortCalls, 1);
      assert.equal(tracker.endCalls, 1);
      assert.equal(seenSessions.length, 2);
      assert.ok(seenSessions.every((s) => s === tracker.sessions[0]));
    }

    // 2. Audit write fails
    {
      const tracker = {
        sessions: [],
        startCalls: 0,
        commitCalls: 0,
        abortCalls: 0,
        endCalls: 0,
      };
      const seenSessions = [];

      mongoose.startSession = async () => createMockSession(tracker);
      const linkAuditFailDoc = new Incident({
        _id: incidentId,
        title: 'Link audit fail',
        description: 'Rollback deployment link on audit failure.',
        service: serviceId,
        reportedBy: adminId,
        severity: 'medium',
        status: 'open',
      });
      Incident.findById = async () => new Incident(linkAuditFailDoc.toObject());
      attachAtomicStatusMock(linkAuditFailDoc, [], (opts) => {
        seenSessions.push(opts?.session);
      });
      IncidentTimeline.create = async (payload, opts) => {
        seenSessions.push(opts?.session);
        return payload;
      };
      AuditLog.create = async (_payload, opts) => {
        seenSessions.push(opts?.session);
        throw new Error('Link audit failed');
      };

      const res = await fetch(
        `${baseUrl}/api/incidents/${incidentId}/link-deployment`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({ deploymentId: String(deploymentId) }),
        }
      );

      assert.equal(res.status, 500);
      assert.equal(tracker.commitCalls, 0);
      assert.equal(tracker.abortCalls, 1);
      assert.equal(tracker.endCalls, 1);
      assert.equal(seenSessions.length, 3);
      assert.ok(seenSessions.every((s) => s === tracker.sessions[0]));
    }
  });

  it('aborts addIncidentComment when AuditLog write fails and preserves original error + ends session', async () => {
    const adminToken = signToken(usersById.get(String(adminId)));
    const serviceId = new mongoose.Types.ObjectId();
    const incidentId = new mongoose.Types.ObjectId();
    const tracker = {
      sessions: [],
      startCalls: 0,
      commitCalls: 0,
      abortCalls: 0,
      endCalls: 0,
    };
    const seenSessions = [];

    Service.findById = async () =>
      new Service({
        _id: serviceId,
        name: 'tx-comment-rollback',
        environment: 'production',
        isActive: true,
        owner: adminId,
      });
    Incident.findById = async () =>
      new Incident({
        _id: incidentId,
        title: 'Comment rollback test',
        description: 'Testing rollback of comment timeline when audit fails.',
        service: serviceId,
        reportedBy: adminId,
        severity: 'low',
        status: 'open',
      });
    mongoose.startSession = async () => createMockSession(tracker);
    IncidentTimeline.create = async (payload, opts) => {
      seenSessions.push(opts?.session);
      return [
        new IncidentTimeline({
          _id: new mongoose.Types.ObjectId(),
          ...payload[0],
        }),
      ];
    };
    AuditLog.create = async (_payload, opts) => {
      seenSessions.push(opts?.session);
      throw new Error('Comment audit failed');
    };

    const res = await fetch(`${baseUrl}/api/incidents/${incidentId}/comments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ message: 'Should roll back on audit failure.' }),
    });

    assert.equal(res.status, 500);
    assert.equal(tracker.startCalls, 1);
    assert.equal(tracker.commitCalls, 0);
    assert.equal(tracker.abortCalls, 1);
    assert.equal(tracker.endCalls, 1);
    assert.equal(seenSessions.length, 2);
    assert.ok(seenSessions.every((s) => s === tracker.sessions[0]));
  });

  it('runInTransaction avoids nested transactions and preserves primary error even if abort/endSession fail', async () => {
    const outerSession = createMockSession();
    const reused = await runInTransaction(
      async (session) => {
        assert.equal(session, outerSession);
        return 'ok';
      },
      {
        session: outerSession,
        startSession: () => {
          throw new Error('Should not start nested session');
        },
      }
    );
    assert.equal(reused, 'ok');
    assert.equal(outerSession.startCalls, 0);
    assert.equal(outerSession.commitCalls, 0);
    assert.equal(outerSession.endCalls, 0);

    let ended = false;
    const failingSession = {
      startTransaction() {},
      async commitTransaction() {},
      async abortTransaction() {
        throw new Error('Abort error');
      },
      async endSession() {
        ended = true;
        throw new Error('End session error');
      },
    };

    await assert.rejects(
      () =>
        runInTransaction(
          async () => {
            throw new Error('Primary domain failure');
          },
          { startSession: async () => failingSession }
        ),
      /Primary domain failure/
    );
    assert.equal(ended, true);
  });

  it('aborts and rolls back createIncident transaction when AuditLog write fails', async () => {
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

    Service.findById = async () =>
      new Service({
        _id: serviceId,
        name: 'tx-create-audit-rollback',
        environment: 'production',
        isActive: true,
        owner: adminId,
      });
    mongoose.startSession = async () => createMockSession(tracker);
    Incident.create = async (payload, opts) => {
      seenSessions.push(opts?.session);
      return [
        new Incident({ _id: new mongoose.Types.ObjectId(), ...payload[0] }),
      ];
    };
    IncidentTimeline.create = async (payload, opts) => {
      seenSessions.push(opts?.session);
      return [
        new IncidentTimeline({
          _id: new mongoose.Types.ObjectId(),
          ...payload[0],
        }),
      ];
    };
    AuditLog.create = async (_payload, opts) => {
      seenSessions.push(opts?.session);
      throw new Error('Create audit failed');
    };

    const res = await fetch(`${baseUrl}/api/incidents`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        title: 'Create audit rollback test',
        description: 'Audit write fails after incident and timeline inserts.',
        service: String(serviceId),
        severity: 'high',
      }),
    });

    assert.equal(res.status, 500);
    assert.equal(tracker.sessions.length, 1);
    assert.equal(tracker.startCalls, 1);
    assert.equal(tracker.commitCalls, 0);
    assert.equal(tracker.abortCalls, 1);
    assert.equal(tracker.endCalls, 1);
    assert.equal(seenSessions.length, 3);
    assert.ok(seenSessions.every((s) => s === tracker.sessions[0]));
  });

  it('aborts and rolls back updateIncident transaction when AuditLog write fails', async () => {
    const adminToken = signToken(usersById.get(String(adminId)));
    const serviceId = new mongoose.Types.ObjectId();
    const incidentId = new mongoose.Types.ObjectId();
    const tracker = {
      sessions: [],
      startCalls: 0,
      commitCalls: 0,
      abortCalls: 0,
      endCalls: 0,
    };
    const seenSessions = [];

    Service.findById = async () =>
      new Service({
        _id: serviceId,
        name: 'tx-update-audit-rollback',
        environment: 'production',
        isActive: true,
        owner: adminId,
      });
    mongoose.startSession = async () => createMockSession(tracker);
    const updateAuditFailDoc = new Incident({
      _id: incidentId,
      title: 'Update audit rollback test',
      description: 'Testing rollback on audit failure in updateIncident.',
      service: serviceId,
      reportedBy: adminId,
      severity: 'low',
      status: 'open',
    });
    Incident.findById = async () => new Incident(updateAuditFailDoc.toObject());
    attachAtomicStatusMock(updateAuditFailDoc, [], (opts) => {
      seenSessions.push(opts?.session);
    });
    IncidentTimeline.create = async (payload, opts) => {
      seenSessions.push(opts?.session);
      return [
        new IncidentTimeline({
          _id: new mongoose.Types.ObjectId(),
          ...payload[0],
        }),
      ];
    };
    AuditLog.create = async (_payload, opts) => {
      seenSessions.push(opts?.session);
      throw new Error('Update audit failed');
    };

    const res = await fetch(`${baseUrl}/api/incidents/${incidentId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ severity: 'high' }),
    });

    assert.equal(res.status, 500);
    assert.equal(tracker.sessions.length, 1);
    assert.equal(tracker.startCalls, 1);
    assert.equal(tracker.commitCalls, 0);
    assert.equal(tracker.abortCalls, 1);
    assert.equal(tracker.endCalls, 1);
    assert.equal(seenSessions.length, 3);
    assert.ok(seenSessions.every((s) => s === tracker.sessions[0]));
  });

  it('aborts updateIncident when the second timeline write (assignment) fails after severity_change succeeds', async () => {
    const adminToken = signToken(usersById.get(String(adminId)));
    const serviceId = new mongoose.Types.ObjectId();
    const incidentId = new mongoose.Types.ObjectId();
    const tracker = {
      sessions: [],
      startCalls: 0,
      commitCalls: 0,
      abortCalls: 0,
      endCalls: 0,
    };
    const seenSessions = [];
    const timelineEventAttempts = [];
    let auditCalled = false;

    Service.findById = async () =>
      new Service({
        _id: serviceId,
        name: 'tx-update-second-tl-rollback',
        environment: 'production',
        isActive: true,
        owner: adminId,
      });
    mongoose.startSession = async () => createMockSession(tracker);
    const secondTlDoc = new Incident({
      _id: incidentId,
      title: 'Second timeline fail in updateIncident',
      description: 'Testing rollback when assignment timeline fails.',
      service: serviceId,
      reportedBy: adminId,
      assignedTo: null,
      severity: 'low',
      status: 'open',
    });
    Incident.findById = async () => new Incident(secondTlDoc.toObject());
    attachAtomicStatusMock(secondTlDoc, [], (opts) => {
      seenSessions.push(opts?.session);
    });
    IncidentTimeline.create = async (payload, opts) => {
      const entry = unwrapCreateDoc(payload);
      seenSessions.push(opts?.session);
      timelineEventAttempts.push(entry.eventType);
      if (timelineEventAttempts.length === 2) {
        throw new Error('Assignment timeline write failed');
      }
      return [
        new IncidentTimeline({
          _id: new mongoose.Types.ObjectId(),
          ...entry,
        }),
      ];
    };
    AuditLog.create = async () => {
      auditCalled = true;
      return [];
    };

    const res = await fetch(`${baseUrl}/api/incidents/${incidentId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        severity: 'critical',
        assignedTo: String(devOneId),
      }),
    });

    assert.equal(res.status, 500);
    assert.equal(auditCalled, false);
    assert.deepEqual(timelineEventAttempts, ['severity_change', 'assignment']);
    assert.equal(tracker.sessions.length, 1);
    assert.equal(tracker.startCalls, 1);
    assert.equal(tracker.commitCalls, 0);
    assert.equal(tracker.abortCalls, 1);
    assert.equal(tracker.endCalls, 1);
    assert.equal(seenSessions.length, 3);
    assert.ok(seenSessions.every((s) => s === tracker.sessions[0]));
  });

  it('aborts updateIncidentStatus when the second timeline write (resolved) fails after status_change succeeds', async () => {
    const adminToken = signToken(usersById.get(String(adminId)));
    const serviceId = new mongoose.Types.ObjectId();
    const incidentId = new mongoose.Types.ObjectId();
    const tracker = {
      sessions: [],
      startCalls: 0,
      commitCalls: 0,
      abortCalls: 0,
      endCalls: 0,
    };
    const seenSessions = [];
    const timelineEventAttempts = [];
    let auditCalled = false;

    Service.findById = async () =>
      new Service({
        _id: serviceId,
        name: 'tx-status-second-tl-rollback',
        environment: 'production',
        isActive: true,
        owner: adminId,
      });
    mongoose.startSession = async () => createMockSession(tracker);
    Incident.findById = async () =>
      new Incident({
        _id: incidentId,
        title: 'Second timeline fail in updateIncidentStatus',
        description: 'Testing rollback when resolved timeline fails.',
        service: serviceId,
        reportedBy: adminId,
        severity: 'high',
        status: 'investigating',
        startedAt: new Date('2026-12-10T08:00:00.000Z'),
      });
    Incident.findOneAndUpdate = async (_filter, update, opts) => {
      seenSessions.push(opts?.session);
      return new Incident({
        _id: incidentId,
        title: 'Second timeline fail in updateIncidentStatus',
        description: 'Testing rollback when resolved timeline fails.',
        service: serviceId,
        reportedBy: adminId,
        severity: 'high',
        status: update.$set.status,
        startedAt: new Date('2026-12-10T08:00:00.000Z'),
        resolvedAt: update.$set.resolvedAt,
        resolutionSummary: update.$set.resolutionSummary,
      });
    };
    IncidentTimeline.create = async (payload, opts) => {
      const entry = unwrapCreateDoc(payload);
      seenSessions.push(opts?.session);
      timelineEventAttempts.push(entry.eventType);
      if (timelineEventAttempts.length === 2) {
        throw new Error('Resolved timeline write failed');
      }
      return [
        new IncidentTimeline({
          _id: new mongoose.Types.ObjectId(),
          ...entry,
        }),
      ];
    };
    AuditLog.create = async () => {
      auditCalled = true;
      return [];
    };

    const res = await fetch(`${baseUrl}/api/incidents/${incidentId}/status`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        status: 'resolved',
        resolutionSummary: 'Mitigated and rolled back.',
      }),
    });

    assert.equal(res.status, 500);
    assert.equal(auditCalled, false);
    assert.deepEqual(timelineEventAttempts, ['status_change', 'resolved']);
    assert.equal(tracker.sessions.length, 1);
    assert.equal(tracker.startCalls, 1);
    assert.equal(tracker.commitCalls, 0);
    assert.equal(tracker.abortCalls, 1);
    assert.equal(tracker.endCalls, 1);
    assert.equal(seenSessions.length, 3);
    assert.ok(seenSessions.every((s) => s === tracker.sessions[0]));
  });

  it('prevents lost updates on competing PATCH /api/incidents/:id updates to severity and assignedTo with 409', async () => {
    const adminToken = signToken(usersById.get(String(adminId)));
    const serviceId = new mongoose.Types.ObjectId();
    const incidentId = new mongoose.Types.ObjectId();
    const timelineCalls = [];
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
        name: 'concurrency-edit-api',
        environment: 'production',
        isActive: true,
        owner: devOneId,
      });

    const doc = new Incident({
      _id: incidentId,
      title: 'Concurrent patch target',
      description: 'Testing conditional atomic update on PATCH incident.',
      service: serviceId,
      reportedBy: adminId,
      assignedTo: null,
      severity: 'medium',
      status: 'open',
    });

    // Barrier forces both concurrent requests to read identical initial state before updating.
    let releaseReads;
    const bothReadPromise = new Promise((resolve) => {
      releaseReads = resolve;
    });
    let readCount = 0;

    Incident.findById = async () => {
      const snapshot = new Incident(doc.toObject());
      readCount += 1;
      if (readCount === 2) {
        releaseReads();
      }
      await bothReadPromise;
      return snapshot;
    };

    attachAtomicStatusMock(doc, capturedUpdates);

    IncidentTimeline.create = async (entry, opts) => {
      const normalized = unwrapCreateDoc(entry);
      timelineCalls.push({ entry: normalized, session: opts?.session });
      return normalized;
    };
    AuditLog.create = async (entry, opts) => {
      const normalized = unwrapCreateDoc(entry);
      auditCalls.push({ entry: normalized, session: opts?.session });
      return normalized;
    };

    const [reqOneRes, reqTwoRes] = await Promise.all([
      fetch(`${baseUrl}/api/incidents/${incidentId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          severity: 'high',
          assignedTo: String(devOneId),
        }),
      }),
      fetch(`${baseUrl}/api/incidents/${incidentId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          severity: 'critical',
          assignedTo: String(devTwoId),
        }),
      }),
    ]);

    const outcomes = [
      {
        status: reqOneRes.status,
        body: await reqOneRes.json(),
        severity: 'high',
        assignedTo: String(devOneId),
      },
      {
        status: reqTwoRes.status,
        body: await reqTwoRes.json(),
        severity: 'critical',
        assignedTo: String(devTwoId),
      },
    ];

    const winner = outcomes.find((o) => o.status === 200);
    const loser = outcomes.find((o) => o.status === 409);

    assert.ok(winner, 'Expected exactly one PATCH request to succeed');
    assert.ok(loser, 'Expected competing stale PATCH request to fail with 409');
    assert.equal(loser.body.success, false);
    assert.match(loser.body.message, /Incident was updated by another request/i);
    assert.equal(doc.severity, winner.severity);
    assert.equal(String(doc.assignedTo), winner.assignedTo);

    assert.equal(capturedUpdates.length, 2);
    for (const call of capturedUpdates) {
      assert.equal(String(call.filter._id), String(incidentId));
      assert.equal(call.filter.severity, 'medium');
      assert.deepEqual(call.filter.$or, [
        { assignedTo: null },
        { assignedTo: { $exists: false } },
      ]);
      assert.equal(call.options.new, true);
      assert.equal(call.options.runValidators, true);
      assert.ok(call.options.session);
    }

    assert.equal(timelineCalls.length, 2);
    assert.equal(timelineCalls[0].entry.eventType, 'severity_change');
    assert.equal(timelineCalls[0].entry.metadata.previousSeverity, 'medium');
    assert.equal(timelineCalls[0].entry.metadata.newSeverity, winner.severity);
    assert.equal(timelineCalls[1].entry.eventType, 'assignment');
    assert.equal(timelineCalls[1].entry.metadata.previousAssignedTo, null);
    assert.equal(timelineCalls[1].entry.metadata.newAssignedTo, winner.assignedTo);

    assert.equal(auditCalls.length, 1);
    assert.equal(auditCalls[0].entry.action, 'INCIDENT_UPDATED');
    assert.equal(auditCalls[0].entry.metadata.previousSeverity, 'medium');
    assert.equal(auditCalls[0].entry.metadata.newSeverity, winner.severity);
    assert.equal(auditCalls[0].entry.metadata.previousAssignedTo, null);
    assert.equal(auditCalls[0].entry.metadata.newAssignedTo, winner.assignedTo);
    assert.equal(tracker.commitCalls, 1);
    assert.equal(tracker.abortCalls, 1);
    assert.equal(tracker.endCalls, 2);
  });

  // Mocked DB test: both requests read the same initial snapshot before either
  // conditional write executes, then Request 1's conditional update commits before
  // Request 2's conditional write runs. In real MongoDB WiredTiger transactions,
  // overlapping uncommitted writes on the same document raise WriteConflict (112 -> 409)
  // even for disjoint fields; this test verifies filter and $set omission when a prior
  // disjoint commit happened before the conditional write.
  it('allows disjoint PATCH /api/incidents/:id updates after an earlier update commits without false stale-read 409s', async () => {
    const adminToken = signToken(usersById.get(String(adminId)));
    const serviceId = new mongoose.Types.ObjectId();
    const incidentId = new mongoose.Types.ObjectId();
    const timelineCalls = [];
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
        name: 'disjoint-patch-api',
        environment: 'production',
        isActive: true,
        owner: devOneId,
      });

    const doc = new Incident({
      _id: incidentId,
      title: 'Original incident title',
      description: 'Testing concurrent updates to disjoint incident fields.',
      service: serviceId,
      reportedBy: adminId,
      assignedTo: null,
      severity: 'low',
      status: 'open',
    });

    let releaseReads;
    const bothReadPromise = new Promise((resolve) => {
      releaseReads = resolve;
    });
    let readCount = 0;

    Incident.findById = async () => {
      const snapshot = new Incident(doc.toObject());
      readCount += 1;
      if (readCount === 2) {
        releaseReads();
      }
      await bothReadPromise;
      return snapshot;
    };

    attachAtomicStatusMock(doc, capturedUpdates);

    IncidentTimeline.create = async (entry) => {
      const normalized = unwrapCreateDoc(entry);
      timelineCalls.push(normalized);
      return normalized;
    };
    AuditLog.create = async (entry) => {
      const normalized = unwrapCreateDoc(entry);
      auditCalls.push(normalized);
      return normalized;
    };

    const [titleRes, triageRes] = await Promise.all([
      fetch(`${baseUrl}/api/incidents/${incidentId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ title: 'Updated incident title cleanly' }),
      }),
      fetch(`${baseUrl}/api/incidents/${incidentId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          severity: 'critical',
          assignedTo: String(devOneId),
        }),
      }),
    ]);

    assert.equal(titleRes.status, 200);
    assert.equal(triageRes.status, 200);
    assert.equal(doc.title, 'Updated incident title cleanly');
    assert.equal(doc.severity, 'critical');
    assert.equal(String(doc.assignedTo), String(devOneId));

    // Omitted fields must be excluded from both filter and $set.
    const titleCall = capturedUpdates.find(
      (c) => c.update.$set.title !== undefined
    );
    assert.ok(titleCall);
    assert.equal(titleCall.filter.title, 'Original incident title');
    assert.equal('severity' in titleCall.filter, false);
    assert.equal('assignedTo' in titleCall.filter, false);
    assert.equal('$or' in titleCall.filter, false);
    assert.deepEqual(Object.keys(titleCall.update.$set), ['title']);
    assert.equal('severity' in titleCall.update.$set, false);
    assert.equal('assignedTo' in titleCall.update.$set, false);
    assert.equal('description' in titleCall.update.$set, false);

    const triageCall = capturedUpdates.find(
      (c) => c.update.$set.severity !== undefined
    );
    assert.ok(triageCall);
    assert.deepEqual(Object.keys(triageCall.update.$set).sort(), [
      'assignedTo',
      'severity',
    ]);
    assert.equal('title' in triageCall.filter, false);
    assert.equal('description' in triageCall.filter, false);

    assert.equal(timelineCalls.length, 2);
    assert.equal(auditCalls.length, 2);
    assert.equal(tracker.commitCalls, 2);
    assert.equal(tracker.abortCalls, 0);
  });

  it('prevents lost updates on competing link-deployment requests for different deployments with 409', async () => {
    const adminToken = signToken(usersById.get(String(adminId)));
    const serviceId = new mongoose.Types.ObjectId();
    const incidentId = new mongoose.Types.ObjectId();
    const depOneId = new mongoose.Types.ObjectId();
    const depTwoId = new mongoose.Types.ObjectId();
    const timelineCalls = [];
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
        name: 'concurrent-link-api',
        environment: 'production',
        isActive: true,
        owner: devOneId,
      });
    Deployment.findById = async (id) => {
      if (String(id) === String(depOneId)) {
        return new Deployment({
          _id: depOneId,
          service: serviceId,
          environment: 'production',
          version: 'v5.1.0',
          commitSha: '1111111',
          initiatedBy: adminId,
        });
      }
      if (String(id) === String(depTwoId)) {
        return new Deployment({
          _id: depTwoId,
          service: serviceId,
          environment: 'production',
          version: 'v5.2.0',
          commitSha: '2222222',
          initiatedBy: adminId,
        });
      }
      return null;
    };

    const doc = new Incident({
      _id: incidentId,
      title: 'Concurrent link incident',
      description: 'Testing conditional atomic link-deployment protection.',
      service: serviceId,
      deployment: null,
      reportedBy: adminId,
      severity: 'high',
      status: 'investigating',
    });

    let releaseReads;
    const bothReadPromise = new Promise((resolve) => {
      releaseReads = resolve;
    });
    let readCount = 0;

    Incident.findById = async () => {
      // Also exercise missing deployment property on raw document for $exists: false branch.
      const plain = doc.toObject();
      delete plain.deployment;
      const snapshot = new Incident(plain);
      snapshot.set('deployment', doc.deployment);
      readCount += 1;
      if (readCount === 2) {
        releaseReads();
      }
      await bothReadPromise;
      return snapshot;
    };

    attachAtomicStatusMock(doc, capturedUpdates);

    IncidentTimeline.create = async (entry) => {
      const normalized = unwrapCreateDoc(entry);
      timelineCalls.push(normalized);
      return normalized;
    };
    AuditLog.create = async (entry) => {
      const normalized = unwrapCreateDoc(entry);
      auditCalls.push(normalized);
      return normalized;
    };

    const [resOne, resTwo] = await Promise.all([
      fetch(`${baseUrl}/api/incidents/${incidentId}/link-deployment`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ deploymentId: String(depOneId) }),
      }),
      fetch(`${baseUrl}/api/incidents/${incidentId}/link-deployment`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ deploymentId: String(depTwoId) }),
      }),
    ]);

    const outcomes = [
      { status: resOne.status, body: await resOne.json(), depId: String(depOneId) },
      { status: resTwo.status, body: await resTwo.json(), depId: String(depTwoId) },
    ];
    const winner = outcomes.find((o) => o.status === 200);
    const loser = outcomes.find((o) => o.status === 409);

    assert.ok(winner, 'Expected exactly one link-deployment request to succeed');
    assert.ok(loser, 'Expected competing stale link-deployment request to get 409');
    assert.equal(loser.body.success, false);
    assert.match(
      loser.body.message,
      /Incident linked deployment was updated by another request/i
    );
    assert.equal(String(doc.deployment), winner.depId);
    assert.equal(winner.body.data.deployment, winner.depId);

    assert.equal(capturedUpdates.length, 2);
    for (const call of capturedUpdates) {
      assert.equal(String(call.filter._id), String(incidentId));
      assert.deepEqual(call.filter.$or, [
        { deployment: null },
        { deployment: { $exists: false } },
      ]);
      assert.equal(call.options.new, true);
      assert.equal(call.options.runValidators, true);
      assert.ok(call.options.session);
    }

    assert.equal(timelineCalls.length, 1);
    assert.equal(timelineCalls[0].eventType, 'deployment_linked');
    assert.equal(timelineCalls[0].metadata.previousDeploymentId, null);
    assert.equal(timelineCalls[0].metadata.deploymentId, winner.depId);
    assert.equal(auditCalls.length, 1);
    assert.equal(auditCalls[0].action, 'INCIDENT_DEPLOYMENT_LINKED');
    assert.equal(auditCalls[0].metadata.previousDeploymentId, null);
    assert.equal(auditCalls[0].metadata.deploymentId, winner.depId);
    assert.equal(tracker.commitCalls, 1);
    assert.equal(tracker.abortCalls, 1);
    assert.equal(tracker.endCalls, 2);
  });

  it('prevents duplicate timeline/audit entries on concurrent identical link-deployment requests with 409', async () => {
    const adminToken = signToken(usersById.get(String(adminId)));
    const serviceId = new mongoose.Types.ObjectId();
    const incidentId = new mongoose.Types.ObjectId();
    const oldDeploymentId = new mongoose.Types.ObjectId();
    const targetDeploymentId = new mongoose.Types.ObjectId();
    const timelineCalls = [];
    const auditCalls = [];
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
        name: 'same-link-api',
        environment: 'production',
        isActive: true,
        owner: devOneId,
      });
    Deployment.findById = async () =>
      new Deployment({
        _id: targetDeploymentId,
        service: serviceId,
        environment: 'production',
        version: 'v6.0.0',
        commitSha: 'aaaaaaa',
        initiatedBy: adminId,
      });

    const doc = new Incident({
      _id: incidentId,
      title: 'Concurrent same-deployment link test',
      description: 'Verifying concurrent duplicate links do not double-log.',
      service: serviceId,
      deployment: oldDeploymentId,
      reportedBy: adminId,
      severity: 'medium',
      status: 'open',
    });

    let releaseReads;
    const bothReadPromise = new Promise((resolve) => {
      releaseReads = resolve;
    });
    let readCount = 0;

    Incident.findById = async () => {
      const snapshot = new Incident(doc.toObject());
      readCount += 1;
      if (readCount === 2) {
        releaseReads();
      }
      await bothReadPromise;
      return snapshot;
    };

    attachAtomicStatusMock(doc);

    IncidentTimeline.create = async (entry) => {
      const normalized = unwrapCreateDoc(entry);
      timelineCalls.push(normalized);
      return normalized;
    };
    AuditLog.create = async (entry) => {
      const normalized = unwrapCreateDoc(entry);
      auditCalls.push(normalized);
      return normalized;
    };

    const [resOne, resTwo] = await Promise.all([
      fetch(`${baseUrl}/api/incidents/${incidentId}/link-deployment`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ deploymentId: String(targetDeploymentId) }),
      }),
      fetch(`${baseUrl}/api/incidents/${incidentId}/link-deployment`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ deploymentId: String(targetDeploymentId) }),
      }),
    ]);

    const statuses = [resOne.status, resTwo.status].sort();
    assert.deepEqual(statuses, [200, 409]);
    assert.equal(String(doc.deployment), String(targetDeploymentId));
    assert.equal(timelineCalls.length, 1);
    assert.equal(
      timelineCalls[0].metadata.previousDeploymentId,
      String(oldDeploymentId)
    );
    assert.equal(
      timelineCalls[0].metadata.deploymentId,
      String(targetDeploymentId)
    );
    assert.equal(auditCalls.length, 1);
    assert.equal(tracker.commitCalls, 1);
    assert.equal(tracker.abortCalls, 1);
    assert.equal(tracker.endCalls, 2);
  });

  it('maps MongoDB WriteConflict inside updateIncident transaction to HTTP 409 and aborts cleanly', async () => {
    const adminToken = signToken(usersById.get(String(adminId)));
    const serviceId = new mongoose.Types.ObjectId();
    const incidentId = new mongoose.Types.ObjectId();
    const timelineCalls = [];
    const auditCalls = [];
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
        name: 'write-conflict-api',
        environment: 'production',
        isActive: true,
        owner: devOneId,
      });

    const doc = new Incident({
      _id: incidentId,
      title: 'Initial incident title',
      description: 'Testing WriteConflict rollback and 409 error mapping.',
      service: serviceId,
      reportedBy: adminId,
      assignedTo: null,
      severity: 'low',
      status: 'open',
    });

    Incident.findById = async () => new Incident(doc.toObject());
    Incident.findOneAndUpdate = async () => {
      const writeConflictErr = new Error(
        'WriteConflict error: this operation conflicted with another operation on deployops.incidents'
      );
      writeConflictErr.code = 112;
      writeConflictErr.codeName = 'WriteConflict';
      writeConflictErr.errorLabels = ['TransientTransactionError'];
      throw writeConflictErr;
    };

    IncidentTimeline.create = async (entry) => {
      const normalized = unwrapCreateDoc(entry);
      timelineCalls.push(normalized);
      return normalized;
    };
    AuditLog.create = async (entry) => {
      const normalized = unwrapCreateDoc(entry);
      auditCalls.push(normalized);
      return normalized;
    };

    const res = await fetch(`${baseUrl}/api/incidents/${incidentId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        title: 'Conflicting title update',
        severity: 'high',
      }),
    });

    const body = await res.json();
    assert.equal(res.status, 409);
    assert.deepEqual(body, {
      success: false,
      message:
        'A concurrent update conflicted with this request. Please refresh and try again.',
    });
    assert.equal(JSON.stringify(body).includes('deployops.incidents'), false);
    assert.equal(doc.title, 'Initial incident title');
    assert.equal(doc.severity, 'low');
    assert.equal(timelineCalls.length, 0);
    assert.equal(auditCalls.length, 0);
    assert.equal(tracker.startCalls, 1);
    assert.equal(tracker.commitCalls, 0);
    assert.equal(tracker.abortCalls, 1);
    assert.equal(tracker.endCalls, 1);
  });
});
