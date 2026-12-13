const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const { connectDB, sanitizeMongoError } = require('../config/db');
const app = require('../server');

describe('MongoDB connection module (db.js)', () => {
  it('redacts embedded credentials from MongoDB error messages', () => {
    const raw =
      'Failed connecting to mongodb+srv://dbuser:SuperSecret123@cluster0.mongodb.net/deployops';
    const sanitized = sanitizeMongoError(raw);

    assert.equal(sanitized.includes('dbuser'), false);
    assert.equal(sanitized.includes('SuperSecret123'), false);
    assert.match(sanitized, /mongodb\+srv:\/\/\*\*\*:\*\*\*@cluster0\.mongodb\.net/);
  });

  it('rejects cleanly when MONGO_URI is missing without calling mongoose.connect', async () => {
    const originalUri = process.env.MONGO_URI;
    const originalConnect = mongoose.connect;
    let connectCalled = false;

    delete process.env.MONGO_URI;
    mongoose.connect = async () => {
      connectCalled = true;
      return {};
    };

    try {
      await assert.rejects(() => connectDB(), /MONGO_URI environment variable is missing/);
      assert.equal(connectCalled, false);
    } finally {
      mongoose.connect = originalConnect;
      if (originalUri !== undefined) {
        process.env.MONGO_URI = originalUri;
      }
    }
  });

  it('connects using process.env.MONGO_URI when configured', async () => {
    const originalUri = process.env.MONGO_URI;
    const originalConnect = mongoose.connect;
    let receivedUri = null;

    process.env.MONGO_URI = 'mongodb+srv://user:pass@example.mongodb.net/deployops';
    mongoose.connect = async (uri) => {
      receivedUri = uri;
      return { connection: { host: 'example.mongodb.net', name: 'deployops' } };
    };

    try {
      const conn = await connectDB();
      assert.equal(receivedUri, process.env.MONGO_URI);
      assert.equal(conn.connection.name, 'deployops');
    } finally {
      mongoose.connect = originalConnect;
      if (originalUri === undefined) {
        delete process.env.MONGO_URI;
      } else {
        process.env.MONGO_URI = originalUri;
      }
    }
  });

  it('masks credentials if mongoose.connect throws an error containing a URI', async () => {
    const originalUri = process.env.MONGO_URI;
    const originalConnect = mongoose.connect;

    process.env.MONGO_URI = 'mongodb+srv://admin:TopSecret@cluster.mongodb.net/deployops';
    mongoose.connect = async () => {
      throw new Error(
        'Authentication failed for mongodb+srv://admin:TopSecret@cluster.mongodb.net/deployops'
      );
    };

    try {
      await assert.rejects(
        () => connectDB(),
        (err) => {
          assert.equal(err.message.includes('TopSecret'), false);
          assert.equal(err.message.includes('admin'), false);
          assert.match(err.message, /Database connection failed:/);
          return true;
        }
      );
    } finally {
      mongoose.connect = originalConnect;
      if (originalUri === undefined) {
        delete process.env.MONGO_URI;
      } else {
        process.env.MONGO_URI = originalUri;
      }
    }
  });
});

describe('Server startup order (server.js)', () => {
  it('does not start listening when database connection fails', async () => {
    const originalListen = app.listen;
    let listenCalled = false;

    app.listen = () => {
      listenCalled = true;
      return {};
    };

    try {
      await assert.rejects(
        () =>
          app.startServer({
            connect: async () => {
              throw new Error('DB unreachable');
            },
            port: 5099,
            validateEnv: () => {},
          }),
        /DB unreachable/
      );
      assert.equal(listenCalled, false);
    } finally {
      app.listen = originalListen;
    }
  });

  it('starts listening only after database connection succeeds', async () => {
    const originalListen = app.listen;
    const events = [];
    const fakeServer = { close: () => {} };

    app.listen = (port, cb) => {
      events.push(`listen:${port}`);
      cb();
      return fakeServer;
    };

    try {
      const server = await app.startServer({
        connect: async () => {
          events.push('connect');
        },
        port: 5099,
        validateEnv: () => {},
      });

      assert.equal(server, fakeServer);
      assert.deepEqual(events, ['connect', 'listen:5099']);
    } finally {
      app.listen = originalListen;
    }
  });
});
