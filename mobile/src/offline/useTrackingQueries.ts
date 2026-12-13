/** @file Project account-scoped offline edits over daily food and bounded weight queries. */

import { useEffect, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { FoodLogEntry } from '@calibrate/api-client';
import { getTodayDate } from '../utils/dates';
import { useAuth } from '../auth/AuthContext';
import { useOfflineOutbox } from './provider';
import { createOutboxNamespace, type QueuedMutation } from './queuedMutation';
import { projectFood, hasActiveFoodMutation, preserveFoodReceiptIdentities, type LocalEntry } from './trackingProjection';
import { projectDatedMetrics } from './cachedMetrics';
const EMPTY: QueuedMutation[] = [];
/** Filters queued tracking mutations to the active account and canonical server namespace. */
export function useScopedTrackingMutations() {
    const { serverUrl, user } = useAuth();
    const { mutations = EMPTY } = useOfflineOutbox();
    const namespace = serverUrl && user ? createOutboxNamespace(serverUrl, user.id) : null;
    return useMemo(() => mutations.filter(mutation => mutation.namespace === namespace), [mutations, namespace]);
}

/** Loads dated food entries while projecting queued edits and preventing stale requests from replacing local intent. */
export function useTrackingFood(date: string) {
    const { api } = useAuth();
    const mutations = useScopedTrackingMutations();
    const queryClient = useQueryClient();
    const cached = queryClient.getQueryData<FoodLogEntry[]>(['mobile-food', date]);
    const pending = hasActiveFoodMutation(mutations, date, cached);
    useEffect(() => { if (pending) void queryClient.cancelQueries({ queryKey: ['mobile-food', date] }); }, [pending, queryClient, date]);
    const query = useQuery({ queryKey: ['mobile-food', date], queryFn: async () => {
        const previous = queryClient.getQueryData<(FoodLogEntry & LocalEntry)[]>(['mobile-food', date]);
        if (pending) return previous ?? [];
        const fresh = await api.getFoodLog(date);
        return preserveFoodReceiptIdentities(fresh, queryClient.getQueryData<(FoodLogEntry & LocalEntry)[]>(['mobile-food', date]));
    }, enabled: !pending });
    const data = useMemo(() => projectFood(query.data, mutations, date), [query.data, mutations, date]);
    return { ...query, data, ...(data ? { isPending: false, isLoading: false, dataUpdatedAt: Math.max(1, query.dataUpdatedAt) } : {}) };
}

/** Loads the latest weight through an inclusive local date while projecting queued edits and canceling stale requests during active mutations. */
export function useTrackingMetrics(enabled = true, date?: string) {
    const { api, user } = useAuth();
    const end = date ?? getTodayDate(user?.timezone);
    const mutations = useScopedTrackingMutations();
    const pending = mutations.some(m => m.operation.startsWith('metric.') && m.state !== 'failed');
    const queryClient = useQueryClient();
    useEffect(() => { if (pending) void queryClient.cancelQueries({ queryKey: ['mobile-metrics'] }); }, [pending, queryClient]);
    const query = useQuery({
        queryKey: ['mobile-metrics', end],
        queryFn: () => api.getMetrics({ latestOnly: true, end }),
        enabled: enabled && !pending
    });
    const data = useMemo(() => projectDatedMetrics(queryClient, query.data, mutations, end),
        [queryClient, query.data, mutations, end]);
    return { ...query, data, ...(data ? { isPending: false, isLoading: false, dataUpdatedAt: Math.max(1, query.dataUpdatedAt) } : {}) };
}
