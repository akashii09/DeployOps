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
const originalIncidentCountDocuments = Incident.countDocuments;
const originalTimelineCreate = IncidentTimeline.create;
const originalTimelineFind = IncidentTimeline.find;
const originalAuditCreate = AuditLog.create;

function restoreModelMethods() {
  User.findById = async (id) => usersById.get(String(id)) || null;
  Service.find = originalServiceFind;
  Service.findById = originalServiceFindById;
  Deployment.findById = originalDeploymentFindById;
  Incident.create = originalIncidentCreate;
  Incident.find = originalIncidentFind;
  Incident.findById = originalIncidentFindById;
  Incident.countDocuments = originalIncidentCountDocuments;
  IncidentTimeline.create = originalTimelineCreate;
  IncidentTimeline.find = originalTimelineFind;
  AuditLog.create = originalAuditCreate;
}

describe('Phase 5 Incidents API (offline HTTP tests)', () => {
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
    Deployment.findById = originalDeploymentFindById;
    Incident.create = originalIncidentCreate;
    Incident.find = originalIncidentFind;
    Incident.findById = originalIncidentFindById;
    Incident.countDocuments = originalIncidentCountDocuments;
    IncidentTimeline.create = originalTimelineCreate;
    IncidentTimeline.find = originalTimelineFind;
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
        ...payload,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

    IncidentTimeline.create = async (entry) => {
      timelineCalls.push(entry);
      return new IncidentTimeline({
        _id: new mongoose.Types.ObjectId(),
        ...entry,
      });
    };

    AuditLog.create = async (entry) => {
      auditCalls.push(entry);
      return entry;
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
    doc.save = async () => doc;

    Incident.findById = async () => doc;
    IncidentTimeline.create = async (entry) => {
      timelineCalls.push(entry);
      return entry;
    };
    AuditLog.create = async (entry) => {
      auditCalls.push(entry);
      return entry;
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
    doc.save = async () => doc;

    Incident.findById = async () => doc;
    IncidentTimeline.create = async (entry) => {
      timelineCalls.push(entry);
      return entry;
    };
    AuditLog.create = async (entry) => {
      auditCalls.push(entry);
      return entry;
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
    IncidentTimeline.create = async (entry) =>
      new IncidentTimeline({
        _id: new mongoose.Types.ObjectId(),
        ...entry,
        createdAt: new Date(),
      });
    AuditLog.create = async (entry) => {
      auditCalls.push(entry);
      return entry;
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
    doc.save = async () => doc;

    Incident.findById = async () => doc;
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
      timelineCalls.push(entry);
      return entry;
    };
    AuditLog.create = async (entry) => {
      auditCalls.push(entry);
      return entry;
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
        ...payload,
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
      assert.equal(timelineCalls.length, 0);
      assert.equal(auditCalls.length, 0);
    }
  });
});
