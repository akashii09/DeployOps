const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { errorHandler } = require('../middleware/errorMiddleware');
const ApiError = require('../utils/ApiError');

function createMockResponse() {
  const response = {
    statusCode: null,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
  return response;
}

describe('Centralized error middleware (errorMiddleware.js)', () => {
  it('maps MongoDB WriteConflict error ({ code: 112, codeName: "WriteConflict" }) to HTTP 409 without exposing internals', () => {
    const res = createMockResponse();
    const err = new Error(
      'WriteConflict error: this operation conflicted with another operation on deployops.incidents txn=99'
    );
    err.code = 112;
    err.codeName = 'WriteConflict';
    err.errorLabels = ['TransientTransactionError'];

    errorHandler(err, {}, res, () => {});

    assert.equal(res.statusCode, 409);
    assert.deepEqual(res.body, {
      success: false,
      message:
        'A concurrent update conflicted with this request. Please refresh and try again.',
    });
    const serialized = JSON.stringify(res.body);
    assert.equal(serialized.includes('deployops.incidents'), false);
    assert.equal(serialized.includes('txn=99'), false);
    assert.equal(serialized.includes('stack'), false);
  });

  it('maps error with codeName: "WriteConflict" even without numeric code to HTTP 409 without leaking internal messages', () => {
    const res = createMockResponse();
    const err = new Error('Internal WiredTiger lock conflict on ns=deployops.services');
    err.codeName = 'WriteConflict';

    errorHandler(err, {}, res, () => {});

    assert.equal(res.statusCode, 409);
    assert.deepEqual(res.body, {
      success: false,
      message:
        'A concurrent update conflicted with this request. Please refresh and try again.',
    });
    assert.equal(JSON.stringify(res.body).includes('WiredTiger'), false);
  });

  it('maps error with code: 112 even without codeName to HTTP 409', () => {
    const res = createMockResponse();
    const err = new Error('MongoDB code 112 internal detail');
    err.code = 112;

    errorHandler(err, {}, res, () => {});

    assert.equal(res.statusCode, 409);
    assert.equal(res.body.success, false);
    assert.equal(JSON.stringify(res.body).includes('internal detail'), false);
  });

  it('preserves existing duplicate-key error (code: 11000) handling as HTTP 409', () => {
    const res = createMockResponse();
    const err = new Error('E11000 duplicate key error collection: deployops.users');
    err.code = 11000;
    err.keyPattern = { email: 1 };

    errorHandler(err, {}, res, () => {});

    assert.equal(res.statusCode, 409);
    assert.deepEqual(res.body, {
      success: false,
      message: 'A record with this email already exists',
    });
  });

  it('does not misclassify unrelated TransientTransactionError network or topology errors as HTTP 409', () => {
    const originalConsoleError = console.error;
    console.error = () => {};

    try {
      const networkErr = new Error('connection 127.0.0.1:27017 closed mid-transaction');
      networkErr.name = 'MongoNetworkError';
      networkErr.code = 'ECONNRESET';
      networkErr.errorLabels = ['TransientTransactionError'];

      const networkRes = createMockResponse();
      errorHandler(networkErr, {}, networkRes, () => {});

      assert.equal(networkRes.statusCode, 500);
      assert.deepEqual(networkRes.body, {
        success: false,
        message: 'Internal server error',
      });
      assert.equal(JSON.stringify(networkRes.body).includes('27017'), false);

      const stepdownErr = new Error('Primary stepped down during transaction');
      stepdownErr.code = 91;
      stepdownErr.codeName = 'ShutdownInProgress';
      stepdownErr.errorLabels = ['TransientTransactionError'];

      const stepdownRes = createMockResponse();
      errorHandler(stepdownErr, {}, stepdownRes, () => {});

      assert.equal(stepdownRes.statusCode, 500);
      assert.deepEqual(stepdownRes.body, {
        success: false,
        message: 'Internal server error',
      });
    } finally {
      console.error = originalConsoleError;
    }
  });

  it('preserves ApiError and generic 500 error handling', () => {
    const originalConsoleError = console.error;
    console.error = () => {};

    try {
      const apiRes = createMockResponse();
      errorHandler(new ApiError(403, 'Forbidden resource'), {}, apiRes, () => {});
      assert.equal(apiRes.statusCode, 403);
      assert.deepEqual(apiRes.body, {
        success: false,
        message: 'Forbidden resource',
      });

      const genericRes = createMockResponse();
      errorHandler(new Error('Sensitive database password leak check'), {}, genericRes, () => {});
      assert.equal(genericRes.statusCode, 500);
      assert.deepEqual(genericRes.body, {
        success: false,
        message: 'Internal server error',
      });
    } finally {
      console.error = originalConsoleError;
    }
  });
});
