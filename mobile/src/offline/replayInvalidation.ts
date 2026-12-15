/** @file Refresh Plan Check and the affected tracking views after offline writes reach the server. */

import type { QueryClient } from '@tanstack/react-query';
import { planCheckQueryKey } from '../progress/queryKeys';
import { affectsPlanCheck, OFFLINE_MUTATION_OPERATIONS } from './mutationKinds';
import type { ReconcileResult } from './reconciler';
import { foodTrackingPauseQueryKey } from '../food/queryKeys';
import { foodDayRangeQueryRoot } from '../food/calendar';

const METRIC_REPLAY_QUERY_KEYS = [
    ['mobile-metrics'],
    ['mobile-metrics-trend'],
    ['mobile-profile'],
    ['mobile-goal'],
    ['mobile-goal-status'],
    ['mobile-in-app-notifications']
] as const;

/** Await one Plan Check refresh per tracking batch and refresh related metric or food-day queries. */
export async function invalidateQueriesAfterOfflineReplay(
    queryClient: Pick<QueryClient, 'invalidateQueries'>,
    result: ReconcileResult
): Promise<void> {
    if (!result.replayedOperations.some(affectsPlanCheck)) return;

    const replayedTrackingMutation = result.replayedOperations.some(operation =>
        operation === OFFLINE_MUTATION_OPERATIONS.START_FOOD_TRACKING_PAUSE ||
        operation === OFFLINE_MUTATION_OPERATIONS.UPDATE_FOOD_TRACKING_PAUSE ||
        operation === OFFLINE_MUTATION_OPERATIONS.RESUME_FOOD_TRACKING ||
        operation === OFFLINE_MUTATION_OPERATIONS.SET_FOOD_DAY_STATUS
    );
    const replayedMetricMutation = result.replayedOperations.some((operation) =>
        operation === OFFLINE_MUTATION_OPERATIONS.ADD_METRIC ||
        operation === OFFLINE_MUTATION_OPERATIONS.DELETE_METRIC
    );
    const queryKeys = [
        ...(replayedMetricMutation ? METRIC_REPLAY_QUERY_KEYS : []),
        planCheckQueryKey,
        ...(replayedTrackingMutation ? [foodTrackingPauseQueryKey, foodDayRangeQueryRoot, ['mobile-food-day'],
            ...(replayedMetricMutation ? [] : [['mobile-goal-status']])] : [])
    ];
    await Promise.all(queryKeys.map((queryKey) =>
        queryClient.invalidateQueries({ queryKey: [...queryKey] })
    ));
}
