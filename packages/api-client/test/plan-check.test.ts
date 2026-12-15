/** @file Verify the Expo progress read uses the versioned Plan check endpoint without a mutation. */

import assert from 'node:assert/strict';
import test from 'node:test';
import { CalibrateApiClient } from '../src/client.ts';

test('Plan check reads tracking windows and saved reports together', async () => {
    const summary = {
        localDate: '2026-11-08', trackingSince: null, trackingDays: 0, weightUnit: 'KG',
        latestWeighInDate: null, needsWeighIn: true, windows: [],
        weeklyReports: [], weeklyReportsEnabled: false
    };
    const client = new CalibrateApiClient({
        baseUrl: 'https://calibrate.example',
        fetchImpl: async (url, init) => {
            assert.equal(String(url), 'https://calibrate.example/api/v1/plan-check');
            assert.equal(init?.method ?? 'GET', 'GET');
            return Response.json(summary);
        }
    });
    assert.deepEqual(await client.getPlanCheck(), summary);
});
