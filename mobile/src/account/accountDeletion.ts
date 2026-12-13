/** @file Share deletion and crash recovery across native and web. An ambiguous response never authorizes device erasure. */
import { ApiError } from '@calibrate/api-client';
import type { AccountDeletionDependencies } from './accountData.shared';
import type { AccountDeletionCleanupNotice } from './accountDeletionNotice';

const DEVICE_CLEANUP_TIMEOUT_MS = 10_000;
type Cleanup = Pick<AccountDeletionDependencies, 'discardOfflineChanges' | 'clearHealthConnectData' | 'clearWearData' | 'clearLocalSession' | 'isCurrentAccount'>;
type Outcome = 'pending' | 'completed';

/** Distinguish transport loss from rejection without displaying provider diagnostics or credentials. */
export class DeletionUnconfirmed extends Error {}

function notice(outcome: Outcome | 'unknown', scope: AccountDeletionDependencies['scope']): AccountDeletionCleanupNotice {
    return { version: 1, scope, outcome, watchCleanupRequired: false, appDataCleanupRequired: false, credentialCleanupRequired: false };
}

/** A blocked platform API must not prevent clearing the remaining credentials. */
async function bounded(work: () => Promise<void>): Promise<void> {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
        await Promise.race([
            Promise.resolve().then(work),
            new Promise<never>((_, reject) => {
                timeout = setTimeout(() => reject(new Error('Device cleanup timed out.')), DEVICE_CLEANUP_TIMEOUT_MS);
            })
        ]);
    } finally {
        clearTimeout(timeout);
    }
}

/** Relaunch repeats only local, account-bound work. Never send the deletion request again. */
export async function resumeAccountCleanup(
    stored: AccountDeletionCleanupNotice,
    dependencies: Cleanup
): Promise<AccountDeletionCleanupNotice> {
    if (!stored.resume || !stored.scope || (stored.outcome !== 'pending' && stored.outcome !== 'completed')
        || !dependencies.isCurrentAccount()) return stored;
    const result = notice(stored.outcome, stored.scope);
    const [offline, health, wear] = await Promise.allSettled([
        bounded(dependencies.discardOfflineChanges),
        bounded(dependencies.clearHealthConnectData),
        bounded(dependencies.clearWearData)
    ]);
    result.watchCleanupRequired = wear.status === 'rejected';
    result.appDataCleanupRequired = offline.status === 'rejected' || health.status === 'rejected'
        || (wear.status === 'rejected' && !(wear.reason instanceof Error && /watch was unreachable/i.test(wear.reason.message)));
    if (!dependencies.isCurrentAccount()) return stored;
    try {
        await bounded(dependencies.clearLocalSession);
    } catch {
        result.appDataCleanupRequired = true;
        result.credentialCleanupRequired = true;
    }
    return result;
}

/** Journal the unknown outcome before dispatch. Only an explicit server response permits account-scoped cleanup. */
export async function deleteAccountAndClearLocalData(
    currentPassword: string,
    dependencies: AccountDeletionDependencies
): Promise<void> {
    if (!dependencies.isCurrentAccount()) throw new Error('Account changed. Sign in again.');
    const unknown = notice('unknown', dependencies.scope);
    // The mounted notice remains available even if device storage is temporarily unavailable.
    await dependencies.persistCleanupNotice(unknown).catch(() => undefined);
    if (!dependencies.isCurrentAccount()) throw new DeletionUnconfirmed();
    let outcome: Outcome;
    try {
        outcome = await dependencies.deleteRemoteAccount(currentPassword);
    } catch (error) {
        if (error instanceof ApiError && [400, 403, 409, 422, 429].includes(error.status)) {
            await dependencies.clearCleanupNotice();
            throw error;
        }
        throw new DeletionUnconfirmed();
    }
    if (outcome !== 'pending' && outcome !== 'completed') throw new DeletionUnconfirmed();
    const accepted = { ...notice(outcome, dependencies.scope), resume: true };
    // Storage loss cannot undo acceptance. Still attempt every cleanup and show guidance in the mounted shell.
    await dependencies.persistCleanupNotice(accepted).catch(() => undefined);
    const result = await resumeAccountCleanup(accepted, dependencies);
    await dependencies.persistCleanupNotice(result).catch(() => undefined);
    if (result.credentialCleanupRequired) {
        throw new Error('Deletion accepted, but local sign-in credentials could not be cleared. Follow the device cleanup guidance.');
    }
}
