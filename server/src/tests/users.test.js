const { describe, it, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

const app = require('../server');
const User = require('../models/User');

const TEST_JWT_SECRET = 'users-directory-test-jwt-secret-32';

const adminId = new mongoose.Types.ObjectId();
const developerOneId = new mongoose.Types.ObjectId();
const developerTwoId = new mongoose.Types.ObjectId();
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
    String(developerOneId),
    new User({
      _id: developerOneId,
      name: 'Alice Developer',
      email: 'alice@example.com',
      passwordHash: '$2b$10$hash',
      role: 'developer',
      isActive: true,
    }),
  ],
  [
    String(developerTwoId),
    new User({
      _id: developerTwoId,
      name: 'Bob Developer',
      email: 'bob@example.com',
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
      email: 'inactive@example.com',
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
    { algorithm: 'HS256', expiresIn: '30m' }
  );
}

function createUsersQueryStub(records, capture = {}) {
  const query = {
    select(fields) {
      capture.select = fields;
      return query;
    },
    sort(sortArg) {
      capture.sort = sortArg;
      return query;
    },
    lean() {
      capture.lean = true;
      return Promise.resolve(records);
    },
  };
  return query;
}

let server;
let baseUrl;
let originalJwtSecret;

const originalUserFindById = User.findById;
const originalUserFind = User.find;

function restoreModelMethods() {
  User.findById = async (id) => usersById.get(String(id)) || null;
  User.find = originalUserFind;
}

describe('Admin Developer Directory API (GET /api/users/developers)', () => {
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
    User.find = originalUserFind;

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

  it('returns 401 for unauthenticated requests without querying User.find', async () => {
    let findCalled = false;
    User.find = () => {
      findCalled = true;
      return createUsersQueryStub([]);
    };

    const res = await fetch(`${baseUrl}/api/users/developers`);
    const body = await res.json();

    assert.equal(res.status, 401);
    assert.equal(body.success, false);
    assert.equal(findCalled, false);
  });

  it('returns 403 for developer and viewer requests without querying User.find', async () => {
    let findCalled = false;
    User.find = () => {
      findCalled = true;
      return createUsersQueryStub([]);
    };

    const devToken = signToken(usersById.get(String(developerOneId)));
    const devRes = await fetch(`${baseUrl}/api/users/developers`, {
      headers: { Authorization: `Bearer ${devToken}` },
    });
    const devBody = await devRes.json();
    assert.equal(devRes.status, 403);
    assert.equal(devBody.success, false);

    const viewerToken = signToken(usersById.get(String(viewerId)));
    const viewerRes = await fetch(`${baseUrl}/api/users/developers`, {
      headers: { Authorization: `Bearer ${viewerToken}` },
    });
    const viewerBody = await viewerRes.json();
    assert.equal(viewerRes.status, 403);
    assert.equal(viewerBody.success, false);

    assert.equal(findCalled, false);
  });

  it('returns 200 with only active Developers sorted alphabetically and minimal id/name/email DTO for admin', async () => {
    const capture = {};
    const allFixtureDocs = Array.from(usersById.values()).map((doc) =>
      doc.toObject({ getters: false, transform: false })
    );

    // Emulate MongoDB applying `{ role: 'developer', isActive: true }` + sort,
    // while retaining extra raw fields to verify serializer strips them.
    User.find = (filter) => {
      capture.filter = filter;
      const matched = allFixtureDocs
        .filter((u) => u.role === filter.role && u.isActive === filter.isActive)
        .sort(
          (a, b) =>
            a.name.localeCompare(b.name) || a.email.localeCompare(b.email)
        )
        .map((u) => ({
          ...u,
          passwordHash: '$2b$10$must-never-leak',
          __v: 0,
        }));
      return createUsersQueryStub(matched, capture);
    };

    const adminToken = signToken(usersById.get(String(adminId)));
    const res = await fetch(`${baseUrl}/api/users/developers`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.equal(body.success, true);
    assert.deepEqual(capture.filter, { role: 'developer', isActive: true });
    assert.equal(capture.select, '_id name email');
    assert.deepEqual(capture.sort, { name: 1, email: 1 });
    assert.equal(capture.lean, true);

    assert.equal(body.data.length, 2);
    assert.deepEqual(body.data, [
      {
        id: String(developerOneId),
        name: 'Alice Developer',
        email: 'alice@example.com',
      },
      {
        id: String(developerTwoId),
        name: 'Bob Developer',
        email: 'bob@example.com',
      },
    ]);

    for (const item of body.data) {
      assert.deepEqual(Object.keys(item).sort(), ['email', 'id', 'name']);
    }

    const serialized = JSON.stringify(body);
    assert.equal(serialized.includes('Admin User'), false);
    assert.equal(serialized.includes('Viewer User'), false);
    assert.equal(serialized.includes('Inactive Dev'), false);
    assert.equal(serialized.includes('must-never-leak'), false);
  });

  it('returns 200 with an empty array when no active Developers exist', async () => {
    User.find = () => createUsersQueryStub([]);

    const adminToken = signToken(usersById.get(String(adminId)));
    const res = await fetch(`${baseUrl}/api/users/developers`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.deepEqual(body, {
      success: true,
      data: [],
    });
  });

  it('handles database query failures through existing centralized error handler without leaking details', async () => {
    User.find = () => {
      throw new Error('Sensitive DB query timeout detail');
    };

    const adminToken = signToken(usersById.get(String(adminId)));
    const res = await fetch(`${baseUrl}/api/users/developers`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const body = await res.json();

    assert.equal(res.status, 500);
    assert.equal(body.success, false);
    assert.equal(body.message, 'Internal server error');
    assert.equal(JSON.stringify(body).includes('Sensitive DB'), false);
  });
});
