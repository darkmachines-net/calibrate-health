/** @file Legacy status and cancellation remain available while new calorie adjustments return a conflict. */

const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

function stubModule(resolvedPath, exports) {
  const moduleInstance = new Module(resolvedPath);
  moduleInstance.exports = exports;
  moduleInstance.loaded = true;
  require.cache[resolvedPath] = moduleInstance;
}

class CalibrationConflictError extends Error {}

function loadRouter(service) {
  const routePath = require.resolve('../src/routes/calibration');
  const servicePath = require.resolve('../src/services/calibration');
  const operationsPath = require.resolve('../src/services/clientOperations');
  const previousService = require.cache[servicePath];
  const previousOperations = require.cache[operationsPath];
  delete require.cache[routePath];
  class ClientOperationConflictError extends Error {}
  stubModule(servicePath, { CalibrationConflictError, ...service });
  stubModule(operationsPath, {
    ClientOperationConflictError,
    parseClientOperationId: (value) => value === undefined ? undefined : String(value)
  });
  const loaded = require('../src/routes/calibration');
  if (previousService) require.cache[servicePath] = previousService;
  else delete require.cache[servicePath];
  if (previousOperations) require.cache[operationsPath] = previousOperations;
  else delete require.cache[operationsPath];
  return loaded.default ?? loaded;
}

function response() {
  return {
    statusCode: 200,
    body: undefined,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
}

function handler(router, method, path) {
  const layer = router.stack.find((candidate) => candidate.route?.path === path && candidate.route.methods?.[method]);
  assert.ok(layer);
  return layer.route.stack[0].handle;
}

test('calibration route requires authentication', async () => {
  const router = loadRouter({});
  const middleware = router.stack.find((candidate) => !candidate.route).handle;
  const res = response();
  let nextCalled = false;
  await middleware({ isAuthenticated: () => false }, res, () => { nextCalled = true; });
  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 401);
});

test('calibration status returns a non-actionable assessment', async () => {
  const expected = { evaluation: { status: 'not_ready' }, recommendation: null };
  const router = loadRouter({ buildCalibrationStatus: async (userId) => ({ ...expected, userId }) });
  const res = response();
  await handler(router, 'get', '/status')({ user: { id: 17 } }, res);
  assert.deepEqual(res.body, { ...expected, userId: 17 });
});

test('apply route preserves the retirement conflict after parsing identifiers', async () => {
  let received = null;
  const router = loadRouter({
    applyCalibrationRecommendation: async (options) => {
      received = options;
      throw new CalibrationConflictError('Recommendations retired');
    }
  });
  const res = response();
  const req = {
    user: { id: 17 },
    params: { id: '9' },
    headers: { 'x-client-operation-id': 'calibration-op-1' },
    get: () => 'calibration-op-1'
  };
  await handler(router, 'post', '/recommendations/:id/apply')(req, res);
  assert.deepEqual(received, { userId: 17, recommendationId: 9, operationId: 'calibration-op-1' });
  assert.equal(res.statusCode, 409);
  assert.deepEqual(res.body, { message: 'Recommendations retired' });
});

test('cancel route forwards the scheduled recommendation and operation identifiers', async () => {
  let received = null;
  const router = loadRouter({
    cancelScheduledCalibrationChange: async (options) => {
      received = options;
      return { recommendation: { id: options.recommendationId }, scheduledChange: null };
    }
  });
  const res = response();
  const req = {
    user: { id: 17 },
    params: { id: '9' },
    headers: { 'x-client-operation-id': 'calibration-op-2' },
    get: () => 'calibration-op-2'
  };
  await handler(router, 'post', '/recommendations/:id/cancel')(req, res);
  assert.deepEqual(received, { userId: 17, recommendationId: 9, operationId: 'calibration-op-2' });
  assert.equal(res.body.recommendation.id, 9);
  assert.equal(res.body.scheduledChange, null);
});
