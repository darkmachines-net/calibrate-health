/** @file Check that profile changes refresh goal status and every dated Plan Check summary. */

import { invalidateProfilePlanningQueries } from './queryInvalidation';
import { planCheckQueryKey } from '../progress/queryKeys';

describe('profile planning query invalidation', () => {
    it('refreshes the profile, goal projection, and Plan Check together', async () => {
        const receivedQueryKeys: unknown[] = [];
        const invalidateQueries = jest.fn(async (filters: { queryKey?: readonly unknown[] }) => {
            receivedQueryKeys.push(filters.queryKey);
        });

        await invalidateProfilePlanningQueries({ invalidateQueries } as never);

        expect(receivedQueryKeys).toEqual([
            ['mobile-profile'],
            ['mobile-goal'],
            ['mobile-goal-status'],
            planCheckQueryKey
        ]);
    });
});
