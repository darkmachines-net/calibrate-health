/** @file Keep stale Plan Check summaries hidden while local tracking changes await sync. */

import { affectsPlanCheck } from './mutationKinds';
import { useOfflineOutbox } from './provider';

/** Report whether any queued tracking changes are still missing from the server summary. */
export function usePendingPlanCheckChanges(): boolean {
    return useOfflineOutbox().mutations.some(({ operation }) => affectsPlanCheck(operation));
}
