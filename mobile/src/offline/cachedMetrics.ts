/** @file Recover earlier weigh-ins from the active account's existing cache without fetching history. */

import type { MetricEntry } from '@calibrate/api-client';
import type { QueryClient } from '@tanstack/react-query';
import type { QueuedMutation } from './queuedMutation';
import { projectMetrics } from './trackingProjection';

/** Choose the newest cached raw reading before a deleted day, excluding other pending deletions. */
export function cachedPredecessor(client: QueryClient, before: string, mutations: readonly QueuedMutation[] = []) {
    const readings = new Map<string, MetricEntry>();
    const remember = ({ id, date, weight }: MetricEntry) => {
        const day = date.slice(0, 10);
        if (day < before) readings.set(day, { id, date, weight });
    };
    for (const [, page] of client.getQueriesData<{ metrics: MetricEntry[] }>({ queryKey: ['mobile-metrics-trend'] })) {
        page?.metrics?.forEach(remember);
    }
    // Prefer dated raw readings, which also include acknowledged writes awaiting a trend refresh.
    for (const [, rows] of client.getQueriesData<MetricEntry[]>({ queryKey: ['mobile-metrics'] })) {
        rows?.forEach(remember);
    }
    const projected = projectMetrics([...readings.values()], mutations);
    return projected?.filter(row => row.date.slice(0, 10) < before)
        .sort((a, b) => b.date.localeCompare(a.date))[0];
}

/** Apply the queue through an inclusive date. Only consult other cached pages if a saved reading disappeared. */
export function projectDatedMetrics(
    client: QueryClient, rows: MetricEntry[] | undefined, mutations: readonly QueuedMutation[], end: string
) {
    const projected = projectMetrics(rows, mutations)?.filter(row => row.date.slice(0, 10) <= end);
    const latest = rows?.[0];
    if (!latest || !projected || projected.some(row => row.id === latest.id)) return projected;
    const previous = cachedPredecessor(client, latest.date.slice(0, 10), mutations);
    if (!previous || projected.some(row => row.date.slice(0, 10) >= previous.date.slice(0, 10))) return projected;
    return [...projected, previous];
}
