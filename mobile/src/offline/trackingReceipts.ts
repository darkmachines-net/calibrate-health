/** @file Apply tracking receipts to the in-memory query cache during offline replay. */

import type { QueryClient } from '@tanstack/react-query';
import type { FoodLogEntry, MetricEntry, TrendMetricsResponse } from '@calibrate/api-client';
import { cachedPredecessor } from './cachedMetrics';
import type { QueuedMutation } from './queuedMutation';
import type { LocalEntry } from './trackingProjection';

/** Update cached day, pause, food, or weight data from an acknowledged replay before its queued row is removed. */
export function applyTrackingReceipt(client: QueryClient, mutation: QueuedMutation, response: unknown) {
    const payload = mutation.payload as Record<string, any>;
    const result = response as Record<string, any>;
    if (mutation.operation.startsWith('food-day.') || mutation.operation.startsWith('food-tracking-pause.')) {
        if (result.day) client.setQueryData(['mobile-food-day', result.day.date], result.day);
        if (result.pause) client.setQueryData(['mobile-food-tracking-pause'], { pause: result.pause });
    } else if (mutation.operation === 'food.create') {
        client.setQueryData<(FoodLogEntry & LocalEntry)[]>(['mobile-food', payload.date], rows => [
            ...(rows ?? []).filter(row => row.id !== result.id),
            { ...result, localOperationId: mutation.id } as FoodLogEntry & LocalEntry
        ]);
    } else if (mutation.operation === 'food.update' || mutation.operation === 'food.delete') {
        client.setQueriesData<(FoodLogEntry & LocalEntry)[]>({ queryKey: ['mobile-food'] }, rows => rows?.flatMap(row => {
            if (row.id !== result.id) return [row];
            return mutation.operation === 'food.delete' ? [] : [{ ...row, ...result }];
        }));
    } else if (mutation.operation === 'metric.add') {
        const saved = result as MetricEntry;
        client.setQueryData(['mobile-metrics', payload.date], [saved]);
        for (const [key, rows] of client.getQueriesData<MetricEntry[]>({ queryKey: ['mobile-metrics'] })) {
            const end = key[1];
            if (typeof end !== 'string' || end <= payload.date || !rows) continue;
            if (!rows.length || rows[0].date.slice(0, 10) <= payload.date) client.setQueryData(key, [saved]);
        }
    } else if (mutation.operation === 'metric.delete') {
        // A later deletion must not recover the just-acknowledged ID from an older trend page.
        client.setQueriesData<TrendMetricsResponse>({ queryKey: ['mobile-metrics-trend'] }, page => {
            if (!page?.metrics.some(row => row.id === result.id)) return page;
            return { ...page, metrics: page.metrics.filter(row => row.id !== result.id) };
        });
        for (const [key, rows] of client.getQueriesData<MetricEntry[]>({ queryKey: ['mobile-metrics'] })) {
            const deleted = rows?.find(row => row.id === result.id);
            if (!deleted || !rows) continue;
            const kept = rows.filter(row => row.id !== result.id);
            const previous = !kept.length && key.length > 1 ? cachedPredecessor(client, deleted.date.slice(0, 10)) : undefined;
            client.setQueryData(key, previous ? [previous] : kept);
        }
    }
}
