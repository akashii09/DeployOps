const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const env = require('../config/env');
const app = require('../server');

describe('JWT and environment configuration (env.js)', () => {
  it('exposes existing configuration values alongside jwtSecret and jwtExpiresIn', () => {
    assert.equal(typeof env.port, 'number');
    assert.equal(typeof env.nodeEnv, 'string');
    assert.equal(typeof env.mongoUri, 'string');
    assert.equal(typeof env.clientUrl, 'string');
    assert.equal(typeof env.jwtSecret, 'string');
    assert.equal(env.jwtExpiresIn, process.env.JWT_EXPIRES_IN || '30m');
  });

  it('builds JWT settings from provided environment variables without mutating defaults', () => {
    const customEnv = env.buildEnv({
      PORT: '6000',
      NODE_ENV: 'test',
      MONGO_URI: 'mongodb://localhost:27017/deployops',
      CLIENT_URL: 'https://deployops.local',
      JWT_SECRET: '  test-only-signing-secret  ',
      JWT_EXPIRES_IN: '45m',
    });

    assert.equal(customEnv.port, 6000);
    assert.equal(customEnv.nodeEnv, 'test');
    assert.equal(customEnv.jwtSecret, 'test-only-signing-secret');
    assert.equal(customEnv.jwtExpiresIn, '45m');

    const fallbackExpiryEnv = env.buildEnv({
      JWT_SECRET: 'another-test-secret',
    });
    assert.equal(fallbackExpiryEnv.jwtExpiresIn, '30m');
  });

  it('requires JWT_SECRET for startup validation without exposing secret values', () => {
    assert.throws(
      () => env.validateStartupEnv({ JWT_EXPIRES_IN: '30m' }),
      /JWT_SECRET environment variable is required/
    );

    assert.throws(
      () => env.validateStartupEnv({ JWT_SECRET: '   ' }),
      /JWT_SECRET environment variable is required/
    );

    const validated = env.validateStartupEnv({
      JWT_SECRET: 'valid-startup-secret',
      JWT_EXPIRES_IN: '30m',
    });
    assert.equal(validated.jwtSecret, 'valid-startup-secret');
    assert.equal(validated.jwtExpiresIn, '30m');
  });

  it('aborts server startup before connecting or listening if JWT validation fails', async () => {
    const originalListen = app.listen;
    let connectCalled = false;
    let listenCalled = false;

    app.listen = () => {
      listenCalled = true;
      return {};
    };

    try {
      await assert.rejects(
        () =>
          app.startServer({
            validateEnv: () => env.validateStartupEnv({}),
            connect: async () => {
              connectCalled = true;
            },
            port: 5099,
          }),
        /JWT_SECRET environment variable is required/
      );
      assert.equal(connectCalled, false);
      assert.equal(listenCalled, false);
    } finally {
      app.listen = originalListen;
    }
  });
});
