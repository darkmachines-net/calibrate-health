/** @file Verify legacy authentication, real identifier validation, retirement errors and scheduled cancellation. */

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
  const databasePath = require.resolve('../src/config/database');
  const previousService = require.cache[servicePath];
  const previousDatabase = require.cache[databasePath];
  delete require.cache[routePath];
  stubModule(servicePath, { CalibrationConflictError, ...service });
  stubModule(databasePath, {});
  const loaded = require('../src/routes/calibration');
  if (previousService) require.cache[servicePath] = previousService;
  else delete require.cache[servicePath];
  if (previousDatabase) require.cache[databasePath] = previousDatabase;
  else delete require.cache[databasePath];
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

test('apply validates identifiers before rejecting valid requests without a service call', async () => {
  const apply = handler(loadRouter({}), 'post', '/recommendations/:id/apply');
  const retired = 'Calorie-target recommendations have been retired. Update the app to view your progress summary.';
  for (const [id, operationId, status, message] of [
    ['0', undefined, 400, 'Invalid recommendation id'],
    ['9', 'bad', 400, 'Invalid x-client-operation-id'],
    ['9', undefined, 409, retired],
    ['9', 'calibration-op-1', 409, retired]
  ]) {
    const res = response();
    await apply({ user: { id: 17 }, params: { id }, headers: {}, get: () => operationId }, res);
    assert.equal(res.statusCode, status);
    assert.deepEqual(res.body, { message });
  }
});

test('cancel route forwards the scheduled recommendation and operation identifiers', async () => {
  let received = null;
  const router = loadRouter({
    cancelScheduledCalibrationChange: async (options) => {
      received = options;
      return { recommendation: null, scheduledChange: null };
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
  assert.equal(res.body.recommendation, null);
  assert.equal(res.body.scheduledChange, null);
});
