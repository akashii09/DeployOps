const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const {
  User,
  Service,
  Deployment,
  Incident,
  IncidentTimeline,
  AuditLog,
} = require('../models');
const { serializeUser } = require('../utils/userSerializer');

const fakeId = () => new mongoose.Types.ObjectId();

describe('Model references verification', () => {
  it('points all ObjectId refs to the expected Mongoose models', () => {
    assert.equal(Service.schema.path('owner').options.ref, 'User');
    assert.equal(Deployment.schema.path('service').options.ref, 'Service');
    assert.equal(Deployment.schema.path('initiatedBy').options.ref, 'User');
    assert.equal(Incident.schema.path('service').options.ref, 'Service');
    assert.equal(Incident.schema.path('deployment').options.ref, 'Deployment');
    assert.equal(Incident.schema.path('reportedBy').options.ref, 'User');
    assert.equal(Incident.schema.path('assignedTo').options.ref, 'User');
    assert.equal(IncidentTimeline.schema.path('incident').options.ref, 'Incident');
    assert.equal(IncidentTimeline.schema.path('author').options.ref, 'User');
    assert.equal(AuditLog.schema.path('actor').options.ref, 'User');
  });
});

describe('User schema validation', () => {
  it('validates a valid developer user and normalizes email with lowercase + trim', async () => {
    const user = new User({
      name: '  Asha Patel  ',
      email: '  Asha.Patel@Example.COM  ',
      passwordHash: '$2b$10$hashedpasswordexample',
      role: 'developer',
    });

    await user.validate();
    assert.equal(user.name, 'Asha Patel');
    assert.equal(user.email, 'asha.patel@example.com');
    assert.equal(user.role, 'developer');
    assert.equal(User.schema.path('passwordHash').options.select, false);
  });

  it('rejects missing required fields and non-spec role values like engineer', async () => {
    const user = new User({
      email: 'bad-email',
      role: 'engineer',
    });

    await assert.rejects(
      () => user.validate(),
      (err) => {
        assert.equal(err.name, 'ValidationError');
        assert.ok(err.errors.name);
        assert.ok(err.errors.email);
        assert.ok(err.errors.passwordHash);
        assert.ok(err.errors.role);
        return true;
      }
    );
  });

  it('defines a unique index on email', () => {
    assert.equal(User.schema.path('email').options.unique, true);
  });

  it('excludes passwordHash and __v from JSON serialization while keeping normal fields', () => {
    const user = new User({
      name: 'Rohan Mehta',
      email: 'rohan@example.com',
      passwordHash: '$2b$10$secretHashValue',
      role: 'viewer',
    });
    user.__v = 0;

    // Document retains passwordHash in memory for auth checks, but JSON omits it.
    assert.equal(user.passwordHash, '$2b$10$secretHashValue');

    const jsonObj = JSON.parse(JSON.stringify(user));
    assert.equal('passwordHash' in jsonObj, false);
    assert.equal('__v' in jsonObj, false);
    assert.equal(jsonObj.name, 'Rohan Mehta');
    assert.equal(jsonObj.email, 'rohan@example.com');
    assert.equal(jsonObj.role, 'viewer');
    assert.equal(jsonObj.isActive, true);
    assert.ok(jsonObj._id);

    const dtoFromDoc = serializeUser(user);
    assert.equal('passwordHash' in dtoFromDoc, false);
    assert.equal('__v' in dtoFromDoc, false);
    assert.equal(dtoFromDoc.email, 'rohan@example.com');
    assert.equal(dtoFromDoc.role, 'viewer');

    const dtoFromLean = serializeUser({
      _id: user._id,
      name: 'Rohan Mehta',
      email: 'rohan@example.com',
      passwordHash: '$2b$10$secretHashValue',
      __v: 2,
      role: 'viewer',
      isActive: true,
    });
    assert.equal('passwordHash' in dtoFromLean, false);
    assert.equal('__v' in dtoFromLean, false);
    assert.equal(dtoFromLean.id, String(user._id));
  });
});

describe('Service schema validation', () => {
  it('validates a valid service and defines unique { name, environment } index', async () => {
    const service = new Service({
      name: 'auth-api',
      environment: 'production',
      owner: fakeId(),
      repositoryUrl: 'https://github.com/example/auth-api',
    });

    await service.validate();
    assert.equal(service.isActive, true);

    const indexes = Service.schema.indexes();
    const hasCompoundUnique = indexes.some(
      ([fields, opts]) =>
        fields.name === 1 &&
        fields.environment === 1 &&
        opts &&
        opts.unique === true
    );
    assert.equal(hasCompoundUnique, true);
  });

  it('rejects missing required fields and invalid environment enum', async () => {
    const service = new Service({
      environment: 'qa',
    });

    await assert.rejects(
      () => service.validate(),
      (err) => {
        assert.equal(err.name, 'ValidationError');
        assert.ok(err.errors.name);
        assert.ok(err.errors.owner);
        assert.ok(err.errors.environment);
        return true;
      }
    );
  });
});

describe('Deployment schema validation', () => {
  it('validates a valid deployment using initiatedBy and allowed statuses', async () => {
    const deployment = new Deployment({
      service: fakeId(),
      environment: 'staging',
      version: 'v1.4.2',
      commitSha: 'A1B2C3D',
      status: 'successful',
      initiatedBy: fakeId(),
      startedAt: new Date('2026-12-01T10:00:00Z'),
      finishedAt: new Date('2026-12-01T10:02:00Z'),
    });

    await deployment.validate();
    assert.equal(deployment.commitSha, 'a1b2c3d');
    assert.equal(deployment.status, 'successful');

    const indexes = Deployment.schema.indexes();
    const hasInitiatedByIndex = indexes.some(
      ([fields]) => fields.initiatedBy === 1 && fields.createdAt === -1
    );
    assert.equal(hasInitiatedByIndex, true);
  });

  it('rejects invalid commitSha, unsupported status enums, missing initiatedBy, and bad dates', async () => {
    const deployment = new Deployment({
      service: fakeId(),
      environment: 'invalid-env',
      version: '1.0.0',
      commitSha: 'not-a-sha!',
      status: 'succeeded',
      startedAt: new Date('2026-12-01T10:05:00Z'),
      finishedAt: new Date('2026-12-01T10:00:00Z'),
    });

    await assert.rejects(
      () => deployment.validate(),
      (err) => {
        assert.equal(err.name, 'ValidationError');
        assert.ok(err.errors.environment);
        assert.ok(err.errors.commitSha);
        assert.ok(err.errors.status);
        assert.ok(err.errors.initiatedBy);
        assert.ok(err.errors.finishedAt);
        return true;
      }
    );
  });

  it('enforces Deployment.environment matching Service.environment when connected', async () => {
    const originalReadyState = Object.getOwnPropertyDescriptor(
      mongoose.connection,
      'readyState'
    );
    const originalFindById = Service.findById;

    Object.defineProperty(mongoose.connection, 'readyState', {
      configurable: true,
      value: 1,
    });

    try {
      Service.findById = () => ({
        select: () => ({
          lean: async () => ({ environment: 'production' }),
        }),
      });

      const matchingDeployment = new Deployment({
        service: fakeId(),
        environment: 'production',
        version: 'v1.0.0',
        commitSha: 'abcdef1',
        initiatedBy: fakeId(),
      });
      await matchingDeployment.validate();

      const mismatchedDeployment = new Deployment({
        service: fakeId(),
        environment: 'staging',
        version: 'v1.0.0',
        commitSha: 'abcdef1',
        initiatedBy: fakeId(),
      });

      await assert.rejects(
        () => mismatchedDeployment.validate(),
        (err) => {
          assert.equal(err.name, 'ValidationError');
          assert.ok(err.errors.environment);
          assert.match(err.errors.environment.message, /must match Service environment/);
          return true;
        }
      );
    } finally {
      Service.findById = originalFindById;
      if (originalReadyState) {
        Object.defineProperty(mongoose.connection, 'readyState', originalReadyState);
      } else {
        delete mongoose.connection.readyState;
      }
    }
  });
});

describe('Incident schema validation', () => {
  it('allows optional assignedTo/deployment and accepts acknowledged status', async () => {
    const incident = new Incident({
      title: 'High API latency in EU region',
      description: 'P95 response time exceeded 2500ms after traffic spike.',
      service: fakeId(),
      reportedBy: fakeId(),
      severity: 'high',
      status: 'acknowledged',
    });

    await incident.validate();
    assert.equal(incident.assignedTo, null);
    assert.equal(incident.deployment, null);
    assert.equal(incident.status, 'acknowledged');
  });

  it('rejects unsupported status enum (mitigated) and resolvedAt earlier than startedAt', async () => {
    const incident = new Incident({
      title: 'Hi',
      description: 'Short',
      service: fakeId(),
      reportedBy: fakeId(),
      severity: 'urgent',
      status: 'mitigated',
      startedAt: new Date('2026-12-01T12:00:00Z'),
      resolvedAt: new Date('2026-12-01T11:00:00Z'),
    });

    await assert.rejects(
      () => incident.validate(),
      (err) => {
        assert.equal(err.name, 'ValidationError');
        assert.ok(err.errors.title);
        assert.ok(err.errors.description);
        assert.ok(err.errors.severity);
        assert.ok(err.errors.status);
        assert.ok(err.errors.resolvedAt);
        return true;
      }
    );
  });
});

describe('IncidentTimeline schema validation', () => {
  it('uses a separate collection and validates previousStatus/newStatus transitions', async () => {
    assert.equal(IncidentTimeline.collection.collectionName, 'incidenttimelines');

    const statusChange = new IncidentTimeline({
      incident: fakeId(),
      eventType: 'status_change',
      message: 'Acknowledged alert and started triage.',
      previousStatus: 'open',
      newStatus: 'acknowledged',
    });

    await statusChange.validate();
    assert.equal(statusChange.author, null);
    assert.equal(statusChange.previousStatus, 'open');
    assert.equal(statusChange.newStatus, 'acknowledged');

    const commentEntry = new IncidentTimeline({
      incident: fakeId(),
      eventType: 'comment',
      message: 'Checking database connection pool metrics.',
    });

    await commentEntry.validate();
    assert.equal(commentEntry.previousStatus, null);
    assert.equal(commentEntry.newStatus, null);
  });

  it('rejects invalid status enums, missing newStatus on status_change, and identical statuses', async () => {
    const invalidEnumEntry = new IncidentTimeline({
      incident: fakeId(),
      eventType: 'status_change',
      message: 'Invalid status test',
      previousStatus: 'mitigated',
      newStatus: 'broken',
    });

    await assert.rejects(
      () => invalidEnumEntry.validate(),
      (err) => {
        assert.equal(err.name, 'ValidationError');
        assert.ok(err.errors.previousStatus);
        assert.ok(err.errors.newStatus);
        return true;
      }
    );

    const missingNewStatus = new IncidentTimeline({
      incident: fakeId(),
      eventType: 'status_change',
      message: 'Missing new status',
    });

    await assert.rejects(
      () => missingNewStatus.validate(),
      (err) => {
        assert.equal(err.name, 'ValidationError');
        assert.ok(err.errors.newStatus);
        return true;
      }
    );

    const sameStatus = new IncidentTimeline({
      incident: fakeId(),
      eventType: 'status_change',
      message: 'No-op status transition',
      previousStatus: 'open',
      newStatus: 'open',
    });

    await assert.rejects(
      () => sameStatus.validate(),
      (err) => {
        assert.equal(err.name, 'ValidationError');
        assert.ok(err.errors.newStatus);
        return true;
      }
    );
  });
});

describe('AuditLog schema validation and append-only protection', () => {
  it('uses a separate collection and allows null actor for system events', async () => {
    assert.equal(AuditLog.collection.collectionName, 'auditlogs');

    const systemLog = new AuditLog({
      actor: null,
      action: 'system_retention_check',
      targetModel: 'System',
    });

    await systemLog.validate();
    assert.equal(systemLog.actor, null);
    assert.equal(systemLog.actorType, 'system');
    assert.equal(systemLog.action, 'SYSTEM_RETENTION_CHECK');
  });

  it('validates actorType consistency', async () => {
    const mismatchLog = new AuditLog({
      actor: null,
      actorType: 'user',
      action: 'LOGIN',
      targetModel: 'User',
    });

    await assert.rejects(
      () => mismatchLog.validate(),
      (err) => {
        assert.equal(err.name, 'ValidationError');
        assert.ok(err.errors.actor);
        return true;
      }
    );
  });

  it('blocks update and delete operations at the application layer', async () => {
    await assert.rejects(
      () => AuditLog.updateOne({ _id: fakeId() }, { action: 'TAMPERED' }),
      /append-only/
    );

    await assert.rejects(
      () => AuditLog.deleteOne({ _id: fakeId() }),
      /append-only/
    );

    const doc = new AuditLog({
      actor: null,
      action: 'TEST_EVENT',
      targetModel: 'System',
    });
    await assert.rejects(() => doc.deleteOne(), /append-only/);

    await assert.rejects(
      () => AuditLog.findOneAndUpdate({ _id: fakeId() }, { status: 'failure' }),
      /append-only/
    );

    await assert.rejects(
      () => AuditLog.findOneAndDelete({ _id: fakeId() }),
      /append-only/
    );
  });
});
