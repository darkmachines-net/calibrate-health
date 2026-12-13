/** @file Verify food and weight projections stay consistent before and after replay acknowledgements. */

import { QueryClient } from '@tanstack/react-query';
import { applyTrackingReceipt } from './trackingReceipts';
import { projectDatedMetrics } from './cachedMetrics';
import { projectFood, preserveFoodReceiptIdentities } from './trackingProjection';
import type { QueuedMutation } from './queuedMutation';

it('keeps acknowledged food visible through partial replay and deduplicates a pre-dequeue crash', () => {
    const client = new QueryClient();
    const date = '2026-07-21';
    const create = { id: 'stable-create', sequence: 1, operation: 'food.create', payload: { date, name: 'Oats', calories: 200, meal_period: 'BREAKFAST' }, state: 'replaying', namespace: 'https://one.invalid::user:1', attemptCount: 1, lastError: null, createdAt: 1, updatedAt: 1 } as QueuedMutation;
    applyTrackingReceipt(client, create, { id: 501, name: 'Oats', calories: 200, meal_period: 'BREAKFAST' });
    const snapshot = JSON.parse(JSON.stringify(client.getQueryData(['mobile-food', date])));
    expect(projectFood(snapshot, [create], date)).toEqual([expect.objectContaining({ id: 501, name: 'Oats' })]);
    expect(projectFood(snapshot, [], date)).toEqual(snapshot);
    const refreshed = preserveFoodReceiptIdentities([{ id: 501, name: 'Server refreshed oats', calories: 210, meal_period: 'BREAKFAST' }], snapshot);
    expect(projectFood(refreshed, [create], date)).toEqual([expect.objectContaining({ id: 501, name: 'Server refreshed oats', calories: 210 })]);
    const edit = { ...create, id: 'stable-edit', operation: 'food.update', payload: { id: 501, update: { calories: 300 } } } as QueuedMutation;
    applyTrackingReceipt(client, edit, { id: 501, name: 'Oats', calories: 300, meal_period: 'BREAKFAST' });
    expect(projectFood(client.getQueryData(['mobile-food', date]), [], date)).toEqual([expect.objectContaining({ calories: 300, localOperationId: 'stable-create' })]);
    applyTrackingReceipt(client, { ...edit, operation: 'food.delete' }, { id: 501 });
    expect(client.getQueryData(['mobile-food', date])).toEqual([]);
    client.clear();
});

it('keeps a cached predecessor while deleting the latest weight offline and after replay', () => {
    const client = new QueryClient();
    const early = { id: 1, date: '2026-07-01', weight: 83 };
    const prior = { id: 2, date: '2026-07-19', weight: 82 };
    const latest = { id: 3, date: '2026-07-20', weight: 81 };
    const future = { id: 4, date: '2026-07-21', weight: 80 };
    const key = ['mobile-metrics', latest.date];
    client.setQueryData(key, [latest]);
    client.setQueryData(['mobile-metrics', early.date], [early]);
    client.setQueryData(['mobile-metrics-trend', 'month'], { metrics: [future, latest, prior] });
    const remove = (row: typeof latest): QueuedMutation => ({
        namespace: 'https://one.invalid::user:1', sequence: row.id, id: String(row.id), operation: 'metric.delete',
        payload: { date: row.date, id: row.id }, state: 'pending', attemptCount: 0, lastError: null, createdAt: 1, updatedAt: 1
    });
    const pending = remove(latest);
    expect(projectDatedMetrics(client, [latest], [pending], latest.date)).toEqual([prior]);
    expect(projectDatedMetrics(client, [latest], [pending, remove(prior)], latest.date)).toEqual([early]);
    expect(projectDatedMetrics(client, [latest], [{ ...pending, state: 'failed' }], latest.date)).toEqual([latest]);
    expect(client.getQueryData(key)).toEqual([latest]);
    applyTrackingReceipt(client, pending, { id: latest.id });
    expect(client.getQueryData(key)).toEqual([prior]);
    applyTrackingReceipt(client, remove(prior), { id: prior.id });
    expect(client.getQueryData(key)).toEqual([early]);
    expect(projectDatedMetrics(new QueryClient(), [latest], [pending], latest.date)).toEqual([]);
    client.clear();
});

it('applies a weight receipt only to eligible dates without replacing later readings', () => {
    const client = new QueryClient();
    const date = '2026-07-21';
    const key = (end: string) => ['mobile-metrics', end];
    const older = { id: 1, date: '2026-07-20', weight: 83 };
    const newer = { id: 3, date: '2026-07-23', weight: 81 };
    const saved = { id: 2, date, weight: 82 };
    client.setQueryData(key(older.date), [older]);
    client.setQueryData(key('2026-07-22'), [older]);
    client.setQueryData(key(newer.date), [newer]);
    applyTrackingReceipt(client, {
        id: 'weight', sequence: 1, namespace: 'https://one.invalid::user:1', operation: 'metric.add',
        payload: { date, weight: saved.weight }, state: 'replaying', attemptCount: 1,
        lastError: null, createdAt: 1, updatedAt: 1
    }, saved);
    expect(client.getQueryData(key(date))).toEqual([saved]);
    expect(client.getQueryData(key(older.date))).toEqual([older]);
    expect(client.getQueryData(key('2026-07-22'))).toEqual([saved]);
    expect(client.getQueryData(key(newer.date))).toEqual([newer]);
    client.clear();
});
