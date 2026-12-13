/** @file Resume accepted device cleanup before session hydration. Never infer acceptance from a missing session. */
import { matchesOfflineOwner } from '../auth/offlineWorkspace';
import { clearOfflineOutboxAccountData } from '../offline/accountCleanup';
import { clearOnboardingDraft } from '../onboarding/draftStorage';
import { resumeAccountCleanup } from './accountDeletion';
import { readAccountDeletionCleanupNotice, writeAccountDeletionCleanupNotice } from './accountDeletionNotice';

type DeviceCleanup = (serverUrl: string, userId: number) => Promise<void>;

/** Check the saved server and account before touching any device state. Unknown requests only restore guidance. */
export async function restoreDeletionNotice(
    serverUrl: string,
    active: () => boolean,
    clearLocalSession: () => Promise<void>,
    clearHealth: DeviceCleanup,
    clearWear: DeviceCleanup
) {
    const stored = await readAccountDeletionCleanupNotice().catch(() => null);
    if (!stored?.scope) return stored;
    const { userId } = stored.scope;
    if (stored.scope.serverUrl !== serverUrl || !await matchesOfflineOwner(serverUrl, userId) || !active()) return null;
    if (!stored.resume || stored.outcome === 'unknown') return stored;
    const result = await resumeAccountCleanup(stored, {
        isCurrentAccount: active,
        discardOfflineChanges: async () => {
            await Promise.all([clearOfflineOutboxAccountData(serverUrl, userId), clearOnboardingDraft(serverUrl, userId)]);
        },
        clearHealthConnectData: () => clearHealth(serverUrl, userId),
        clearWearData: () => clearWear(serverUrl, userId),
        clearLocalSession
    });
    if (active()) await writeAccountDeletionCleanupNotice(result).catch(() => undefined);
    return result;
}
