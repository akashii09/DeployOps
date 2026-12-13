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

  it('requires JWT_SECRET of at least 32 non-whitespace characters for startup validation without exposing secret values', () => {
    assert.equal(env.MIN_JWT_SECRET_LENGTH, 32);

    // Missing secret
    assert.throws(
      () => env.validateStartupEnv({ JWT_EXPIRES_IN: '30m' }),
      /JWT_SECRET environment variable is required/
    );

    // Empty secret
    assert.throws(
      () => env.validateStartupEnv({ JWT_SECRET: '', JWT_EXPIRES_IN: '30m' }),
      /JWT_SECRET environment variable is required/
    );

    // Whitespace-only secret
    assert.throws(
      () => env.validateStartupEnv({ JWT_SECRET: '   \t\n  ' }),
      /JWT_SECRET environment variable is required/
    );

    // Short secret (< 32 characters) and must not leak secret value
    const shortSecret = 'short-secret-value-under-32';
    assert.throws(
      () => env.validateStartupEnv({ JWT_SECRET: shortSecret }),
      (err) => {
        assert.match(
          err.message,
          /JWT_SECRET must contain at least 32 non-whitespace characters/
        );
        assert.equal(err.message.includes(shortSecret), false);
        return true;
      }
    );

    // 31 non-whitespace characters (boundary below 32)
    assert.throws(
      () => env.validateStartupEnv({ JWT_SECRET: 'a'.repeat(31) }),
      /JWT_SECRET must contain at least 32 non-whitespace characters/
    );

    // Padded internal whitespace cannot bypass 32 non-whitespace chars
    assert.throws(
      () =>
        env.validateStartupEnv({
          JWT_SECRET: `${'a'.repeat(16)}${' '.repeat(16)}${'b'.repeat(10)}`,
        }),
      /JWT_SECRET must contain at least 32 non-whitespace characters/
    );

    // Exactly 32 non-whitespace characters passes
    const exactSecret = 'a'.repeat(32);
    const exactValidated = env.validateStartupEnv({
      JWT_SECRET: exactSecret,
      JWT_EXPIRES_IN: '30m',
    });
    assert.equal(exactValidated.jwtSecret, exactSecret);
    assert.equal(exactValidated.jwtExpiresIn, '30m');

    // Longer than 32 characters passes
    const longSecret = 'b'.repeat(48);
    const longValidated = env.validateStartupEnv({
      JWT_SECRET: `  ${longSecret}  `,
      JWT_EXPIRES_IN: '30m',
    });
    assert.equal(longValidated.jwtSecret, longSecret);
    assert.equal(longValidated.jwtExpiresIn, '30m');
  });

  it('aborts server startup before connecting or listening if JWT validation fails for missing or short secrets', async () => {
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

      await assert.rejects(
        () =>
          app.startServer({
            validateEnv: () =>
              env.validateStartupEnv({ JWT_SECRET: 'too-short-jwt-secret' }),
            connect: async () => {
              connectCalled = true;
            },
            port: 5099,
          }),
        /JWT_SECRET must contain at least 32 non-whitespace characters/
      );
      assert.equal(connectCalled, false);
      assert.equal(listenCalled, false);
    } finally {
      app.listen = originalListen;
    }
  });
});
