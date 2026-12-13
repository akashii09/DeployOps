const { describe, it, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

const app = require('../server');
const User = require('../models/User');
const Service = require('../models/Service');
const Deployment = require('../models/Deployment');
const Incident = require('../models/Incident');
const AuditLog = require('../models/AuditLog');

const TEST_JWT_SECRET = 'phase6-dashboard-test-jwt-secret';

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
    { algorithm: 'HS256', expiresIn: '30m' }
  );
}

let server;
let baseUrl;
let originalJwtSecret;

const originalUserFindById = User.findById;
const originalServiceFind = Service.find;
const originalServiceAggregate = Service.aggregate;
const originalDeploymentFind = Deployment.find;
const originalDeploymentAggregate = Deployment.aggregate;
const originalIncidentFind = Incident.find;
const originalIncidentAggregate = Incident.aggregate;
const originalServiceCreate = Service.create;
const originalDeploymentCreate = Deployment.create;
const originalIncidentCreate = Incident.create;
const originalAuditCreate = AuditLog.create;

function restoreModelMethods() {
  User.findById = async (id) => usersById.get(String(id)) || null;
  Service.find = originalServiceFind;
  Service.aggregate = originalServiceAggregate;
  Deployment.find = originalDeploymentFind;
  Deployment.aggregate = originalDeploymentAggregate;
  Incident.find = originalIncidentFind;
  Incident.aggregate = originalIncidentAggregate;
  Service.create = originalServiceCreate;
  Deployment.create = originalDeploymentCreate;
  Incident.create = originalIncidentCreate;
  AuditLog.create = originalAuditCreate;
}

describe('Phase 6 Dashboard Summary API (offline HTTP tests)', () => {
  before(async () => {
    originalJwtSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = TEST_JWT_SECRET;
    restoreModelMethods();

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
    Service.aggregate = originalServiceAggregate;
    Deployment.find = originalDeploymentFind;
    Deployment.aggregate = originalDeploymentAggregate;
    Incident.find = originalIncidentFind;
    Incident.aggregate = originalIncidentAggregate;
    Service.create = originalServiceCreate;
    Deployment.create = originalDeploymentCreate;
    Incident.create = originalIncidentCreate;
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

  it('requires authentication (401 without token) and enforces read-only endpoint', async () => {
    const unauthRes = await fetch(`${baseUrl}/api/dashboard/summary`);
    assert.equal(unauthRes.status, 401);

    const adminToken = signToken(usersById.get(String(adminId)));
    const postRes = await fetch(`${baseUrl}/api/dashboard/summary`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(postRes.status, 404);
  });

  it('Admin and Viewer receive global dashboard metrics, correct KPIs, and zero-mutation behavior', async () => {
    const adminToken = signToken(usersById.get(String(adminId)));
    const viewerToken = signToken(usersById.get(String(viewerId)));
    const svcId = new mongoose.Types.ObjectId();
    const depId1 = new mongoose.Types.ObjectId();
    const depId2 = new mongoose.Types.ObjectId();
    const incId1 = new mongoose.Types.ObjectId();

    let mutationAttempted = false;
    Service.create = async () => {
      mutationAttempted = true;
      return {};
    };
    Deployment.create = async () => {
      mutationAttempted = true;
      return {};
    };
    Incident.create = async () => {
      mutationAttempted = true;
      return {};
    };
    AuditLog.create = async () => {
      mutationAttempted = true;
      return {};
    };

    let capturedServicePipelines = [];
    Service.aggregate = async (pipeline) => {
      capturedServicePipelines.push(pipeline);
      return [
        { _id: true, count: 5 },
        { _id: false, count: 2 },
      ];
    };
    let capturedDeploymentAggPipelines = [];
    Deployment.aggregate = async (pipeline) => {
      capturedDeploymentAggPipelines.push(pipeline);
      return [
        { _id: 'pending', count: 1 },
        { _id: 'in_progress', count: 2 },
        { _id: 'successful', count: 9 },
        { _id: 'failed', count: 3 },
      ];
    };
    let capturedIncidentAggPipelines = [];
    Incident.aggregate = async (pipeline) => {
      capturedIncidentAggPipelines.push(pipeline);
      if (pipeline[1].$group._id === '$status') {
        return [
          { _id: 'open', count: 2 },
          { _id: 'acknowledged', count: 1 },
          { _id: 'investigating', count: 3 },
          { _id: 'resolved', count: 4 },
          { _id: 'closed', count: 5 },
        ];
      }
      return [
        { _id: 'low', count: 3 },
        { _id: 'medium', count: 5 },
        { _id: 'high', count: 4 },
        { _id: 'critical', count: 3 },
      ];
    };

    let capturedDeploymentFindFilters = [];
    let capturedDeploymentSort = null;
    let capturedDeploymentLimit = null;
    Deployment.find = (filter) => {
      capturedDeploymentFindFilters.push(filter);
      return {
        sort: (sortObj) => {
          capturedDeploymentSort = sortObj;
          return {
            limit: async (limitVal) => {
              capturedDeploymentLimit = limitVal;
              return [
                new Deployment({
                  _id: depId2,
                  service: svcId,
                  environment: 'production',
                  version: 'v2.0.0',
                  commitSha: 'abcdef2',
                  status: 'successful',
                  initiatedBy: devOneId,
                  createdAt: new Date('2026-12-12T12:00:00Z'),
                }),
                new Deployment({
                  _id: depId1,
                  service: svcId,
                  environment: 'production',
                  version: 'v1.9.0',
                  commitSha: 'abcdef1',
                  status: 'failed',
                  initiatedBy: devOneId,
                  createdAt: new Date('2026-12-12T11:00:00Z'),
                }),
              ];
            },
          };
        },
      };
    };

    let capturedIncidentFindFilters = [];
    let capturedIncidentSort = null;
    let capturedIncidentLimit = null;
    Incident.find = (filter) => {
      capturedIncidentFindFilters.push(filter);
      return {
        sort: (sortObj) => {
          capturedIncidentSort = sortObj;
          return {
            limit: async (limitVal) => {
              capturedIncidentLimit = limitVal;
              return [
                new Incident({
                  _id: incId1,
                  title: 'Production latency spike',
                  description: 'P95 response times exceeded threshold.',
                  service: svcId,
                  reportedBy: devOneId,
                  severity: 'high',
                  status: 'open',
                  createdAt: new Date('2026-12-12T12:05:00Z'),
                }),
              ];
            },
          };
        },
      };
    };

    for (const token of [adminToken, viewerToken]) {
      capturedServicePipelines = [];
      capturedDeploymentAggPipelines = [];
      capturedIncidentAggPipelines = [];
      capturedDeploymentFindFilters = [];
      capturedIncidentFindFilters = [];

      const res = await fetch(`${baseUrl}/api/dashboard/summary`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const body = await res.json();

      assert.equal(res.status, 200);
      assert.equal(capturedServicePipelines.length, 1);
      assert.deepEqual(capturedServicePipelines[0][0].$match, {});
      assert.equal(capturedDeploymentAggPipelines.length, 1);
      assert.deepEqual(capturedDeploymentAggPipelines[0][0].$match, {});
      assert.equal(capturedIncidentAggPipelines.length, 2);
      assert.deepEqual(capturedIncidentAggPipelines[0][0].$match, {});
      assert.deepEqual(capturedIncidentAggPipelines[1][0].$match, {});
      assert.deepEqual(capturedDeploymentFindFilters, [{}]);
      assert.deepEqual(capturedIncidentFindFilters, [{}]);
      assert.equal(body.success, true);
      assert.equal(body.data.scope, 'global');
      assert.equal(body.data.environment, null);
      assert.deepEqual(body.data.services, {
        total: 7,
        active: 5,
        inactive: 2,
      });
      // completed = 9 + 3 = 12; successRate = (9 / 12) * 100 = 75
      assert.deepEqual(body.data.deployments, {
        total: 15,
        completed: 12,
        successRate: 75,
        byStatus: {
          pending: 1,
          in_progress: 2,
          successful: 9,
          failed: 3,
        },
      });
      // active = open (2) + acknowledged (1) + investigating (3) = 6 (excludes resolved/closed)
      assert.deepEqual(body.data.incidents, {
        total: 15,
        active: 6,
        byStatus: {
          open: 2,
          acknowledged: 1,
          investigating: 3,
          resolved: 4,
          closed: 5,
        },
        bySeverity: {
          low: 3,
          medium: 5,
          high: 4,
          critical: 3,
        },
      });
      assert.deepEqual(capturedDeploymentSort, { createdAt: -1 });
      assert.equal(capturedDeploymentLimit, 5);
      assert.deepEqual(capturedIncidentSort, { createdAt: -1 });
      assert.equal(capturedIncidentLimit, 5);
      assert.equal(body.data.recentDeployments.length, 2);
      assert.equal(body.data.recentDeployments[0].id, String(depId2));
      assert.equal(body.data.recentIncidents.length, 1);
      assert.equal(body.data.recentIncidents[0].id, String(incId1));
    }

    assert.equal(mutationAttempted, false);
  });

  it('Developer receives shared Service counts but strictly owned Deployment and Incident data (including with ?environment=production)', async () => {
    const devOneToken = signToken(usersById.get(String(devOneId)));
    const ownedProdServiceId = new mongoose.Types.ObjectId();
    const capturedServiceQueries = [];
    const capturedDeploymentPipelines = [];
    const capturedIncidentPipelines = [];
    let capturedDeploymentFindFilter = null;
    let capturedIncidentFindFilter = null;

    Service.aggregate = async (pipeline) => {
      assert.deepEqual(pipeline[0].$match, { environment: 'production' });
      return [{ _id: true, count: 10 }];
    };
    Service.find = (filter) => {
      capturedServiceQueries.push(filter);
      return {
        select: async () => [{ _id: ownedProdServiceId }],
      };
    };

    Deployment.aggregate = async (pipeline) => {
      capturedDeploymentPipelines.push(pipeline);
      return [{ _id: 'successful', count: 2 }];
    };
    Deployment.find = (filter) => {
      capturedDeploymentFindFilter = filter;
      return {
        sort: () => ({
          limit: async () => [],
        }),
      };
    };

    Incident.aggregate = async (pipeline) => {
      capturedIncidentPipelines.push(pipeline);
      if (pipeline[1].$group._id === '$status') {
        return [{ _id: 'open', count: 1 }];
      }
      return [{ _id: 'critical', count: 1 }];
    };
    Incident.find = (filter) => {
      capturedIncidentFindFilter = filter;
      return {
        sort: () => ({
          limit: async () => [],
        }),
      };
    };

    const res = await fetch(
      `${baseUrl}/api/dashboard/summary?environment=production`,
      {
        headers: { Authorization: `Bearer ${devOneToken}` },
      }
    );
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.equal(body.data.scope, 'owned_services');
    assert.equal(body.data.environment, 'production');
    // Shared Service catalog counts
    assert.deepEqual(body.data.services, { total: 10, active: 10, inactive: 0 });
    // Ownership resolved via Service.find({ owner: devOneId, environment: 'production' })
    assert.equal(capturedServiceQueries.length, 1);
    assert.equal(String(capturedServiceQueries[0].owner), String(devOneId));
    assert.equal(capturedServiceQueries[0].environment, 'production');

    // Ownership must NOT put `{ owner: ... }` directly in Deployment/Incident pipelines
    assert.equal(
      'owner' in capturedDeploymentPipelines[0][0].$match,
      false
    );
    assert.deepEqual(
      capturedDeploymentPipelines[0][0].$match.service.$in.map(String),
      [String(ownedProdServiceId)]
    );
    assert.equal(
      capturedDeploymentPipelines[0][0].$match.environment,
      'production'
    );
    assert.deepEqual(
      capturedDeploymentFindFilter.service.$in.map(String),
      [String(ownedProdServiceId)]
    );

    assert.equal(capturedIncidentPipelines.length, 2);
    for (const incidentPipeline of capturedIncidentPipelines) {
      assert.equal('owner' in incidentPipeline[0].$match, false);
      assert.deepEqual(Object.keys(incidentPipeline[0].$match), ['service']);
      assert.deepEqual(
        incidentPipeline[0].$match.service.$in.map(String),
        [String(ownedProdServiceId)]
      );
    }
    assert.deepEqual(
      capturedIncidentFindFilter.service.$in.map(String),
      [String(ownedProdServiceId)]
    );

    assert.equal(body.data.deployments.total, 2);
    assert.equal(body.data.deployments.successRate, 100);
    assert.equal(body.data.incidents.total, 1);
    assert.equal(body.data.incidents.active, 1);
  });

  it('Developer without environment receives owned Deployment and Incident data across all their services', async () => {
    const devOneToken = signToken(usersById.get(String(devOneId)));
    const ownedSvcA = new mongoose.Types.ObjectId();
    const ownedSvcB = new mongoose.Types.ObjectId();
    const recentDepId = new mongoose.Types.ObjectId();
    const recentIncId = new mongoose.Types.ObjectId();
    const capturedServiceQueries = [];
    const capturedServiceAggMatches = [];
    const capturedDeploymentPipelines = [];
    const capturedIncidentPipelines = [];
    let capturedDeploymentFindFilter = null;
    let capturedIncidentFindFilter = null;

    Service.aggregate = async (pipeline) => {
      capturedServiceAggMatches.push(pipeline[0].$match);
      return [
        { _id: true, count: 6 },
        { _id: false, count: 1 },
      ];
    };
    Service.find = (filter) => {
      capturedServiceQueries.push(filter);
      return {
        select: async () => [{ _id: ownedSvcA }, { _id: ownedSvcB }],
      };
    };

    Deployment.aggregate = async (pipeline) => {
      capturedDeploymentPipelines.push(pipeline);
      return [
        { _id: 'successful', count: 3 },
        { _id: 'failed', count: 1 },
      ];
    };
    Deployment.find = (filter) => {
      capturedDeploymentFindFilter = filter;
      return {
        sort: () => ({
          limit: async () => [
            new Deployment({
              _id: recentDepId,
              service: ownedSvcA,
              environment: 'staging',
              version: 'v1.2.0',
              commitSha: '1234abc',
              status: 'successful',
              initiatedBy: devOneId,
            }),
          ],
        }),
      };
    };

    Incident.aggregate = async (pipeline) => {
      capturedIncidentPipelines.push(pipeline);
      if (pipeline[1].$group._id === '$status') {
        return [{ _id: 'investigating', count: 2 }];
      }
      return [{ _id: 'high', count: 2 }];
    };
    Incident.find = (filter) => {
      capturedIncidentFindFilter = filter;
      return {
        sort: () => ({
          limit: async () => [
            new Incident({
              _id: recentIncId,
              title: 'Owned staging outage',
              description: 'Staging cache node unreachable.',
              service: ownedSvcB,
              reportedBy: devOneId,
              severity: 'high',
              status: 'investigating',
            }),
          ],
        }),
      };
    };

    const res = await fetch(`${baseUrl}/api/dashboard/summary`, {
      headers: { Authorization: `Bearer ${devOneToken}` },
    });
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.equal(body.data.scope, 'owned_services');
    assert.equal(body.data.environment, null);
    assert.deepEqual(capturedServiceAggMatches, [{}]);
    assert.equal(capturedServiceQueries.length, 1);
    assert.equal(String(capturedServiceQueries[0].owner), String(devOneId));
    assert.equal('environment' in capturedServiceQueries[0], false);

    assert.equal(capturedDeploymentPipelines.length, 1);
    assert.equal('owner' in capturedDeploymentPipelines[0][0].$match, false);
    assert.equal('environment' in capturedDeploymentPipelines[0][0].$match, false);
    assert.deepEqual(Object.keys(capturedDeploymentPipelines[0][0].$match), [
      'service',
    ]);
    assert.deepEqual(
      capturedDeploymentPipelines[0][0].$match.service.$in.map(String),
      [String(ownedSvcA), String(ownedSvcB)]
    );
    assert.equal('owner' in capturedDeploymentFindFilter, false);
    assert.equal('environment' in capturedDeploymentFindFilter, false);
    assert.deepEqual(
      capturedDeploymentFindFilter.service.$in.map(String),
      [String(ownedSvcA), String(ownedSvcB)]
    );

    assert.equal(capturedIncidentPipelines.length, 2);
    for (const incidentPipeline of capturedIncidentPipelines) {
      assert.equal('owner' in incidentPipeline[0].$match, false);
      assert.deepEqual(Object.keys(incidentPipeline[0].$match), ['service']);
      assert.deepEqual(
        incidentPipeline[0].$match.service.$in.map(String),
        [String(ownedSvcA), String(ownedSvcB)]
      );
    }
    assert.equal('owner' in capturedIncidentFindFilter, false);
    assert.deepEqual(
      capturedIncidentFindFilter.service.$in.map(String),
      [String(ownedSvcA), String(ownedSvcB)]
    );

    assert.deepEqual(body.data.services, { total: 7, active: 6, inactive: 1 });
    assert.equal(body.data.deployments.total, 4);
    assert.equal(body.data.deployments.successRate, 75);
    assert.equal(body.data.incidents.total, 2);
    assert.equal(body.data.incidents.active, 2);
    assert.equal(body.data.recentDeployments.length, 1);
    assert.equal(body.data.recentDeployments[0].id, String(recentDepId));
    assert.equal(body.data.recentIncidents.length, 1);
    assert.equal(body.data.recentIncidents[0].id, String(recentIncId));
  });

  it('Developer owning only staging services receives zero metrics when requesting ?environment=production', async () => {
    const devOneToken = signToken(usersById.get(String(devOneId)));
    const capturedServiceQueries = [];
    let queriedDeploymentsOrIncidents = false;

    Service.aggregate = async (pipeline) => {
      assert.deepEqual(pipeline[0].$match, { environment: 'production' });
      // Another developer owns 3 active production services
      return [{ _id: true, count: 3 }];
    };
    Service.find = (filter) => {
      capturedServiceQueries.push(filter);
      return {
        // devOne has no production services (only staging)
        select: async () => [],
      };
    };

    Deployment.aggregate = async () => {
      queriedDeploymentsOrIncidents = true;
      return [];
    };
    Deployment.find = () => {
      queriedDeploymentsOrIncidents = true;
      return { sort: () => ({ limit: async () => [] }) };
    };
    Incident.aggregate = async () => {
      queriedDeploymentsOrIncidents = true;
      return [];
    };
    Incident.find = () => {
      queriedDeploymentsOrIncidents = true;
      return { sort: () => ({ limit: async () => [] }) };
    };

    const res = await fetch(
      `${baseUrl}/api/dashboard/summary?environment=production`,
      {
        headers: { Authorization: `Bearer ${devOneToken}` },
      }
    );
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.equal(capturedServiceQueries.length, 1);
    assert.equal(String(capturedServiceQueries[0].owner), String(devOneId));
    assert.equal(capturedServiceQueries[0].environment, 'production');
    assert.equal(queriedDeploymentsOrIncidents, false);
    assert.equal(body.data.scope, 'owned_services');
    assert.equal(body.data.environment, 'production');
    assert.deepEqual(body.data.services, { total: 3, active: 3, inactive: 0 });
    assert.deepEqual(body.data.deployments, {
      total: 0,
      completed: 0,
      successRate: null,
      byStatus: {
        pending: 0,
        in_progress: 0,
        successful: 0,
        failed: 0,
      },
    });
    assert.deepEqual(body.data.incidents, {
      total: 0,
      active: 0,
      byStatus: {
        open: 0,
        acknowledged: 0,
        investigating: 0,
        resolved: 0,
        closed: 0,
      },
      bySeverity: {
        low: 0,
        medium: 0,
        high: 0,
        critical: 0,
      },
    });
    assert.deepEqual(body.data.recentDeployments, []);
    assert.deepEqual(body.data.recentIncidents, []);
  });

  it('Developer with no owned Services receives zero Deployment/Incident metrics and empty recent arrays without falling back to global data', async () => {
    const devTwoToken = signToken(usersById.get(String(devTwoId)));
    let queriedDeploymentsOrIncidents = false;

    Service.aggregate = async () => [{ _id: true, count: 4 }];
    Service.find = () => ({
      select: async () => [],
    });

    Deployment.aggregate = async () => {
      queriedDeploymentsOrIncidents = true;
      return [];
    };
    Deployment.find = () => {
      queriedDeploymentsOrIncidents = true;
      return { sort: () => ({ limit: async () => [] }) };
    };
    Incident.aggregate = async () => {
      queriedDeploymentsOrIncidents = true;
      return [];
    };
    Incident.find = () => {
      queriedDeploymentsOrIncidents = true;
      return { sort: () => ({ limit: async () => [] }) };
    };

    const res = await fetch(`${baseUrl}/api/dashboard/summary`, {
      headers: { Authorization: `Bearer ${devTwoToken}` },
    });
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.equal(queriedDeploymentsOrIncidents, false);
    assert.equal(body.data.scope, 'owned_services');
    assert.deepEqual(body.data.services, { total: 4, active: 4, inactive: 0 });
    assert.deepEqual(body.data.deployments, {
      total: 0,
      completed: 0,
      successRate: null,
      byStatus: {
        pending: 0,
        in_progress: 0,
        successful: 0,
        failed: 0,
      },
    });
    assert.deepEqual(body.data.incidents, {
      total: 0,
      active: 0,
      byStatus: {
        open: 0,
        acknowledged: 0,
        investigating: 0,
        resolved: 0,
        closed: 0,
      },
      bySeverity: {
        low: 0,
        medium: 0,
        high: 0,
        critical: 0,
      },
    });
    assert.deepEqual(body.data.recentDeployments, []);
    assert.deepEqual(body.data.recentIncidents, []);
  });

  it('applies environment filtering to Service, Deployment, and Incident queries for Admin/Viewer', async () => {
    const adminToken = signToken(usersById.get(String(adminId)));
    const viewerToken = signToken(usersById.get(String(viewerId)));
    const stagingSvcId = new mongoose.Types.ObjectId();
    let capturedServiceMatch = null;
    let capturedServiceFind = null;
    let capturedDeploymentMatch = null;
    let capturedDeploymentFindFilter = null;
    let capturedIncidentMatches = [];
    let capturedIncidentFindFilter = null;

    Service.aggregate = async (pipeline) => {
      capturedServiceMatch = pipeline[0].$match;
      return [{ _id: true, count: 2 }];
    };
    Service.find = (filter) => {
      capturedServiceFind = filter;
      return {
        select: async () => [{ _id: stagingSvcId }],
      };
    };
    Deployment.aggregate = async (pipeline) => {
      capturedDeploymentMatch = pipeline[0].$match;
      return [{ _id: 'failed', count: 1 }];
    };
    Deployment.find = (filter) => {
      capturedDeploymentFindFilter = filter;
      return {
        sort: () => ({ limit: async () => [] }),
      };
    };
    Incident.aggregate = async (pipeline) => {
      capturedIncidentMatches.push(pipeline[0].$match);
      if (pipeline[1].$group._id === '$status') {
        return [{ _id: 'open', count: 1 }];
      }
      return [{ _id: 'medium', count: 1 }];
    };
    Incident.find = (filter) => {
      capturedIncidentFindFilter = filter;
      return {
        sort: () => ({ limit: async () => [] }),
      };
    };

    for (const token of [adminToken, viewerToken]) {
      capturedServiceMatch = null;
      capturedServiceFind = null;
      capturedDeploymentMatch = null;
      capturedDeploymentFindFilter = null;
      capturedIncidentMatches = [];
      capturedIncidentFindFilter = null;

      const res = await fetch(
        `${baseUrl}/api/dashboard/summary?environment=staging`,
        {
          headers: { Authorization: `Bearer ${token}` },
        }
      );
      const body = await res.json();

      assert.equal(res.status, 200);
      assert.equal(body.data.scope, 'global');
      assert.equal(body.data.environment, 'staging');
      assert.deepEqual(capturedServiceMatch, { environment: 'staging' });
      assert.deepEqual(capturedServiceFind, { environment: 'staging' });
      assert.deepEqual(capturedDeploymentMatch, { environment: 'staging' });
      assert.deepEqual(capturedDeploymentFindFilter, { environment: 'staging' });
      assert.equal(capturedIncidentMatches.length, 2);
      for (const incidentMatch of capturedIncidentMatches) {
        assert.deepEqual(
          incidentMatch.service.$in.map(String),
          [String(stagingSvcId)]
        );
      }
      assert.deepEqual(
        capturedIncidentFindFilter.service.$in.map(String),
        [String(stagingSvcId)]
      );
      assert.deepEqual(body.data.services, { total: 2, active: 2, inactive: 0 });
      assert.equal(body.data.deployments.byStatus.failed, 1);
      assert.equal(body.data.incidents.total, 1);
    }

    // If no services exist in that environment, incidents return zeroed metrics without querying Incident
    Service.find = () => ({ select: async () => [] });
    let incidentQueried = false;
    Incident.aggregate = async () => {
      incidentQueried = true;
      return [];
    };
    Incident.find = () => {
      incidentQueried = true;
      return { sort: () => ({ limit: async () => [] }) };
    };

    for (const token of [adminToken, viewerToken]) {
      incidentQueried = false;
      const emptyEnvRes = await fetch(
        `${baseUrl}/api/dashboard/summary?environment=development`,
        {
          headers: { Authorization: `Bearer ${token}` },
        }
      );
      const emptyEnvBody = await emptyEnvRes.json();
      assert.equal(emptyEnvRes.status, 200);
      assert.equal(incidentQueried, false);
      assert.deepEqual(emptyEnvBody.data.incidents, {
        total: 0,
        active: 0,
        byStatus: {
          open: 0,
          acknowledged: 0,
          investigating: 0,
          resolved: 0,
          closed: 0,
        },
        bySeverity: {
          low: 0,
          medium: 0,
          high: 0,
          critical: 0,
        },
      });
      assert.deepEqual(emptyEnvBody.data.recentIncidents, []);
    }
  });

  it('rejects invalid environment, invalid recentLimit, and unsupported query parameters with 400', async () => {
    const adminToken = signToken(usersById.get(String(adminId)));

    const badQueries = [
      'environment=qa',
      'environment=',
      'recentLimit=0',
      'recentLimit=21',
      'recentLimit=-3',
      'recentLimit=5.5',
      'recentLimit=abc',
      'recentLimit=',
      `owner=${devOneId}`,
      `service=${new mongoose.Types.ObjectId()}`,
      'scope=global',
      'environment=staging&environment=production',
    ];

    for (const qs of badQueries) {
      const res = await fetch(`${baseUrl}/api/dashboard/summary?${qs}`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const body = await res.json();
      assert.equal(res.status, 400, `Expected 400 for query ?${qs}`);
      assert.equal(body.success, false);
    }
  });

  it('handles recentLimit=1 and recentLimit=20 boundary values accurately', async () => {
    const viewerToken = signToken(usersById.get(String(viewerId)));
    let capturedDeploymentLimit = null;
    let capturedIncidentLimit = null;

    Service.aggregate = async () => [];
    Deployment.aggregate = async () => [];
    Incident.aggregate = async () => [];
    Deployment.find = () => ({
      sort: () => ({
        limit: async (limitVal) => {
          capturedDeploymentLimit = limitVal;
          return [];
        },
      }),
    });
    Incident.find = () => ({
      sort: () => ({
        limit: async (limitVal) => {
          capturedIncidentLimit = limitVal;
          return [];
        },
      }),
    });

    const minRes = await fetch(
      `${baseUrl}/api/dashboard/summary?recentLimit=1`,
      {
        headers: { Authorization: `Bearer ${viewerToken}` },
      }
    );
    assert.equal(minRes.status, 200);
    assert.equal(capturedDeploymentLimit, 1);
    assert.equal(capturedIncidentLimit, 1);

    const maxRes = await fetch(
      `${baseUrl}/api/dashboard/summary?recentLimit=20`,
      {
        headers: { Authorization: `Bearer ${viewerToken}` },
      }
    );
    assert.equal(maxRes.status, 200);
    assert.equal(capturedDeploymentLimit, 20);
    assert.equal(capturedIncidentLimit, 20);
  });

  it('returns successRate: null when completed deployments are zero and computes percentage when completed deployments exist', async () => {
    const adminToken = signToken(usersById.get(String(adminId)));

    Service.aggregate = async () => [];
    Incident.aggregate = async () => [];
    Deployment.find = () => ({ sort: () => ({ limit: async () => [] }) });
    Incident.find = () => ({ sort: () => ({ limit: async () => [] }) });

    // Only pending & in_progress -> completed = 0 -> successRate = null
    Deployment.aggregate = async () => [
      { _id: 'pending', count: 4 },
      { _id: 'in_progress', count: 3 },
    ];
    const noCompletedRes = await fetch(`${baseUrl}/api/dashboard/summary`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const noCompletedBody = await noCompletedRes.json();
    assert.equal(noCompletedRes.status, 200);
    assert.equal(noCompletedBody.data.deployments.total, 7);
    assert.equal(noCompletedBody.data.deployments.completed, 0);
    assert.equal(noCompletedBody.data.deployments.successRate, null);

    // 2 successful, 1 failed, 5 pending -> completed = 3 -> successRate = 66.67
    Deployment.aggregate = async () => [
      { _id: 'pending', count: 5 },
      { _id: 'successful', count: 2 },
      { _id: 'failed', count: 1 },
    ];
    const mixedRes = await fetch(`${baseUrl}/api/dashboard/summary`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const mixedBody = await mixedRes.json();
    assert.equal(mixedRes.status, 200);
    assert.equal(mixedBody.data.deployments.total, 8);
    assert.equal(mixedBody.data.deployments.completed, 3);
    assert.equal(mixedBody.data.deployments.successRate, 66.67);
  });

  it('returns complete zero-initialized buckets when database has no records', async () => {
    const adminToken = signToken(usersById.get(String(adminId)));

    Service.aggregate = async () => [];
    Deployment.aggregate = async () => [];
    Incident.aggregate = async () => [];
    Deployment.find = () => ({ sort: () => ({ limit: async () => [] }) });
    Incident.find = () => ({ sort: () => ({ limit: async () => [] }) });

    const res = await fetch(`${baseUrl}/api/dashboard/summary`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.deepEqual(body.data, {
      scope: 'global',
      environment: null,
      services: {
        total: 0,
        active: 0,
        inactive: 0,
      },
      deployments: {
        total: 0,
        completed: 0,
        successRate: null,
        byStatus: {
          pending: 0,
          in_progress: 0,
          successful: 0,
          failed: 0,
        },
      },
      incidents: {
        total: 0,
        active: 0,
        byStatus: {
          open: 0,
          acknowledged: 0,
          investigating: 0,
          resolved: 0,
          closed: 0,
        },
        bySeverity: {
          low: 0,
          medium: 0,
          high: 0,
          critical: 0,
        },
      },
      recentDeployments: [],
      recentIncidents: [],
    });
  });

  it('counts only open, acknowledged, and investigating in incidents.active (excluding resolved and closed)', async () => {
    const adminToken = signToken(usersById.get(String(adminId)));

    Service.aggregate = async () => [];
    Deployment.aggregate = async () => [];
    Deployment.find = () => ({ sort: () => ({ limit: async () => [] }) });
    Incident.find = () => ({ sort: () => ({ limit: async () => [] }) });
    Incident.aggregate = async (pipeline) => {
      if (pipeline[1].$group._id === '$status') {
        return [
          { _id: 'resolved', count: 10 },
          { _id: 'closed', count: 5 },
        ];
      }
      return [{ _id: 'low', count: 15 }];
    };

    const res = await fetch(`${baseUrl}/api/dashboard/summary`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.equal(body.data.incidents.total, 15);
    assert.equal(body.data.incidents.active, 0);
  });

  it('does not expose sensitive populated fields or audit data in recent deployments and incidents', async () => {
    const viewerToken = signToken(usersById.get(String(viewerId)));
    const svcId = new mongoose.Types.ObjectId();
    const depId = new mongoose.Types.ObjectId();
    const incId = new mongoose.Types.ObjectId();

    Service.aggregate = async () => [];
    Deployment.aggregate = async () => [];
    Incident.aggregate = async () => [];

    Deployment.find = () => ({
      sort: () => ({
        limit: async () => [
          {
            _id: depId,
            __v: 3,
            service: {
              _id: svcId,
              name: 'secret-svc',
              repositoryUrl: 'https://github.com/private/repo',
              healthCheckUrl: 'https://internal.local/health',
              owner: adminId,
            },
            environment: 'production',
            version: 'v1.0.0',
            commitSha: '1234567',
            branch: 'main',
            status: 'successful',
            initiatedBy: {
              _id: devOneId,
              email: 'dev1@example.com',
              passwordHash: '$2b$10$secretHash',
            },
            releaseNotes: 'Deploy note',
            startedAt: null,
            finishedAt: null,
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        ],
      }),
    });

    Incident.find = () => ({
      sort: () => ({
        limit: async () => [
          {
            _id: incId,
            __v: 2,
            title: 'Incident title',
            description: 'Incident description details.',
            service: {
              _id: svcId,
              repositoryUrl: 'https://github.com/private/repo',
              healthCheckUrl: 'https://internal.local/health',
              owner: adminId,
            },
            deployment: { _id: depId },
            severity: 'high',
            status: 'open',
            reportedBy: {
              _id: devOneId,
              email: 'dev1@example.com',
              passwordHash: '$2b$10$secretHash',
            },
            assignedTo: {
              _id: devTwoId,
              email: 'dev2@example.com',
              passwordHash: '$2b$10$anotherSecret',
            },
            startedAt: new Date(),
            resolvedAt: null,
            resolutionSummary: '',
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        ],
      }),
    });

    const res = await fetch(`${baseUrl}/api/dashboard/summary`, {
      headers: { Authorization: `Bearer ${viewerToken}` },
    });
    const body = await res.json();
    const rawJson = JSON.stringify(body);

    assert.equal(res.status, 200);
    assert.equal(rawJson.includes('passwordHash'), false);
    assert.equal(rawJson.includes('$2b$10$'), false);
    assert.equal(rawJson.includes('dev1@example.com'), false);
    assert.equal(rawJson.includes('dev2@example.com'), false);
    assert.equal(rawJson.includes('repositoryUrl'), false);
    assert.equal(rawJson.includes('healthCheckUrl'), false);
    assert.equal(rawJson.includes('owner'), false);
    assert.equal(rawJson.includes('__v'), false);
    assert.equal('auditLogs' in body.data, false);
    assert.deepEqual(Object.keys(body.data.recentDeployments[0]).sort(), [
      'branch',
      'commitSha',
      'createdAt',
      'environment',
      'finishedAt',
      'id',
      'initiatedBy',
      'releaseNotes',
      'service',
      'startedAt',
      'status',
      'updatedAt',
      'version',
    ]);
    assert.deepEqual(Object.keys(body.data.recentIncidents[0]).sort(), [
      'assignedTo',
      'createdAt',
      'deployment',
      'description',
      'id',
      'reportedBy',
      'resolutionSummary',
      'resolvedAt',
      'service',
      'severity',
      'startedAt',
      'status',
      'title',
      'updatedAt',
    ]);
    assert.equal(body.data.recentDeployments[0].service, String(svcId));
    assert.equal(body.data.recentDeployments[0].initiatedBy, String(devOneId));
    assert.equal(body.data.recentIncidents[0].service, String(svcId));
    assert.equal(body.data.recentIncidents[0].reportedBy, String(devOneId));
    assert.equal(body.data.recentIncidents[0].assignedTo, String(devTwoId));
  });
});
