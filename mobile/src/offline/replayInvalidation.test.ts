/** @file Verify offline replay waits for Plan Check and refreshes each affected tracking view once. */

import { planCheckQueryKey } from '../progress/queryKeys';
import { OFFLINE_MUTATION_OPERATIONS } from './mutationKinds';
import { invalidateQueriesAfterOfflineReplay } from './replayInvalidation';

function replayResult(replayedOperations: string[]) {
    return {
        replayed: replayedOperations.length,
        replayedOperations,
        failedMutation: null,
        deferredMutation: null,
        retryAfterMs: null
    };
}

describe('offline replay query invalidation', () => {
    it.each([
        OFFLINE_MUTATION_OPERATIONS.START_FOOD_TRACKING_PAUSE,
        OFFLINE_MUTATION_OPERATIONS.UPDATE_FOOD_TRACKING_PAUSE,
        OFFLINE_MUTATION_OPERATIONS.RESUME_FOOD_TRACKING,
        OFFLINE_MUTATION_OPERATIONS.SET_FOOD_DAY_STATUS
    ])('refreshes the shared pause, actual day and history after %s replays', async operation => {
        const invalidateQueries = jest.fn(async () => undefined);
        await invalidateQueriesAfterOfflineReplay({ invalidateQueries } as never, replayResult([operation]));
        for (const queryKey of [['mobile-food-tracking-pause'], ['mobile-food-day'], ['mobile-food-days']]) {
            expect(invalidateQueries).toHaveBeenCalledWith({ queryKey });
        }
    });
    it.each([
        OFFLINE_MUTATION_OPERATIONS.ADD_METRIC,
        OFFLINE_MUTATION_OPERATIONS.DELETE_METRIC
    ])('refreshes metric-derived and notification state after %s', async (operation) => {
        const receivedQueryKeys: unknown[] = [];
        const invalidateQueries = jest.fn(async (filters: { queryKey?: readonly unknown[] }) => {
            receivedQueryKeys.push(filters.queryKey);
        });

        await invalidateQueriesAfterOfflineReplay(
            { invalidateQueries } as never,
            replayResult([operation])
        );

        expect(receivedQueryKeys).toEqual([
            ['mobile-metrics'],
            ['mobile-metrics-trend'],
            ['mobile-profile'],
            ['mobile-goal'],
            ['mobile-goal-status'],
            ['mobile-in-app-notifications'],
            planCheckQueryKey
        ]);
    });

    it.each(Object.values(OFFLINE_MUTATION_OPERATIONS))('waits for Plan Check after %s', async operation => {
        let finishRefresh!: () => void;
        const refresh = new Promise<void>(resolve => { finishRefresh = resolve; });
        const invalidateQueries = jest.fn(({ queryKey }: { queryKey: string[] }) =>
            queryKey[0] === planCheckQueryKey[0] ? refresh : Promise.resolve()
        );
        const finished = jest.fn();
        const invalidation = invalidateQueriesAfterOfflineReplay(
            { invalidateQueries } as never, replayResult([operation])
        ).then(finished);

        await Promise.resolve();
        expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: planCheckQueryKey });
        expect(finished).not.toHaveBeenCalled();
        finishRefresh();
        await invalidation;
        expect(finished).toHaveBeenCalledTimes(1);
    });

    it('refreshes Plan Check and goal status once for a mixed batch', async () => {
        const invalidateQueries = jest.fn(async (_filters: { queryKey: readonly unknown[] }) => undefined);
        await invalidateQueriesAfterOfflineReplay({ invalidateQueries } as never, replayResult([
            OFFLINE_MUTATION_OPERATIONS.ADD_METRIC, OFFLINE_MUTATION_OPERATIONS.SET_FOOD_DAY_STATUS
        ]));
        const calls = invalidateQueries.mock.calls;
        expect(calls.filter(([filters]) => filters.queryKey[0] === planCheckQueryKey[0])).toHaveLength(1);
        expect(calls.filter(([filters]) => filters.queryKey[0] === 'mobile-goal-status')).toHaveLength(1);
    });

    it('does not refresh Plan Check for unrelated replayed operations', async () => {
        const invalidateQueries = jest.fn(async () => undefined);

        await invalidateQueriesAfterOfflineReplay(
            { invalidateQueries } as never,
            replayResult(['unrelated.future-operation'])
        );

        expect(invalidateQueries).not.toHaveBeenCalled();
    });
});
