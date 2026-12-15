/** @file Refresh server-owned goal, profile and Plan Check queries after planning or unit changes. */

import type { QueryClient } from '@tanstack/react-query';
import { planCheckQueryKey } from '../progress/queryKeys';

const PROFILE_PLANNING_QUERY_KEYS = [
    ['mobile-profile'],
    ['mobile-goal'],
    ['mobile-goal-status'],
    planCheckQueryKey
] as const;

/** Refresh every server-owned planning view after a profile or unit change. */
export async function invalidateProfilePlanningQueries(
    queryClient: Pick<QueryClient, 'invalidateQueries'>
): Promise<void> {
    await Promise.all(PROFILE_PLANNING_QUERY_KEYS.map((queryKey) =>
        queryClient.invalidateQueries({ queryKey: [...queryKey] })
    ));
}
