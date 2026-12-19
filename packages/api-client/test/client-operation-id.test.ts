/** @file Checks replay headers, request paths and local-date payloads for offline and reviewed writes. */

import assert from 'node:assert/strict';
import test from 'node:test';
import { CalibrateApiClient } from '../src/client.ts';

type CapturedRequest = {
    url: string;
    init: RequestInit;
};

const createClient = (requests: CapturedRequest[]): CalibrateApiClient =>
    new CalibrateApiClient({
        baseUrl: 'https://calibrate.example/',
        fetchImpl: (async (input, init) => {
            requests.push({ url: String(input), init: init ?? {} });
            if (init?.method === 'DELETE') return new Response(null, { status: 204 });
            return new Response('{}', {
                status: 200,
                headers: { 'content-type': 'application/json' }
            });
        }) as typeof fetch
    });

const getOperationId = (request: CapturedRequest): string | null =>
    new Headers(request.init.headers).get('x-client-operation-id');

type WriteCase = [string, string, (client: CalibrateApiClient, id: string) => Promise<unknown>];

const change = {
    expected_version: 'a'.repeat(64), target_weight_grams: 81000,
    lower_weight_grams: 80000, upper_weight_grams: 82000
};

const writes: WriteCase[] = [
    ['POST', 'food', (api, id) => api.createFoodLog({
        name: 'Apple', calories: 95, meal_period: 'BREAKFAST', date: '2026-07-11'
    }, id)],
    ['PATCH', 'food/42', (api, id) => api.updateFoodLog(42, { calories: 420 }, id)],
    ['DELETE', 'food/42', (api, id) => api.deleteFoodLog(42, id)],
    ['POST', 'metrics', (api, id) => api.addMetric({ weight: 82.5, date: '2026-07-11' }, id)],
    ['DELETE', 'metrics/24', (api, id) => api.deleteMetric(24, id)],
    ['POST', 'goals', (api, id) => api.createGoal({ start_weight: 82, target_weight: 76, daily_deficit: 500 }, id)],
    ['POST', 'goals/transition', (api, id) => api.transitionGoal({ ...change, daily_deficit: 0, tracking: true }, id)],
    ['PATCH', 'goals/11/maintenance', (api, id) => api.editMaintenanceGoal(11, change, id)],
    ['PATCH', 'user/preferences', (api, id) => api.updatePreferences({ weight_unit: 'KG' }, id)]
];

for (const [method, path, write] of writes) {
    test(`${method} ${path} forwards the caller's operation ID`, async () => {
        const requests: CapturedRequest[] = [];
        const result = await write(createClient(requests), 'replay-operation-1');
        assert.equal(requests.length, 1);
        assert.equal(requests[0].url, 'https://calibrate.example/api/v1/' + path);
        assert.equal(requests[0].init.method, method);
        assert.equal(getOperationId(requests[0]), 'replay-operation-1');
        if (method === 'DELETE') assert.equal(result, undefined);
    });
}

test('day status and pause writes preserve each operation ID and local date, including clearing a resume estimate', async () => {
    const requests: CapturedRequest[] = [];
    const client = createClient(requests);
    await client.updateFoodDay({ date: '2026-07-10', is_complete: true }, 'complete-day');
    await client.setFoodDayStatus({ date: '2026-07-11', status: 'INCOMPLETE' }, 'set-status');
    await client.startFoodTrackingPause({ starts_on: '2026-07-12', expected_resume_on: '2026-07-14' }, 'pause-start');
    await client.updateFoodTrackingPause({ expected_resume_on: null }, 'pause-edit');
    await client.resumeFoodTracking({ resumed_on: '2026-07-13' }, 'pause-resume');

    assert.deepEqual(requests.map(request => [
        request.init.method, new URL(request.url).pathname, getOperationId(request), JSON.parse(String(request.init.body))
    ]), [
        ['PATCH', '/api/v1/food-days', 'complete-day', { date: '2026-07-10', is_complete: true }],
        ['PATCH', '/api/v1/food-days', 'set-status', { date: '2026-07-11', status: 'INCOMPLETE' }],
        ['POST', '/api/v1/food-days/pause', 'pause-start', { starts_on: '2026-07-12', expected_resume_on: '2026-07-14' }],
        ['PATCH', '/api/v1/food-days/pause', 'pause-edit', { expected_resume_on: null }],
        ['POST', '/api/v1/food-days/resume', 'pause-resume', { resumed_on: '2026-07-13' }]
    ]);
});

test('operation ID header is omitted when callers do not provide one', async () => {
    const requests: CapturedRequest[] = [];
    const client = createClient(requests);

    await client.addMetric({ weight: 82.5, date: '2026-07-11' });

    assert.equal(getOperationId(requests[0]), null);
});
