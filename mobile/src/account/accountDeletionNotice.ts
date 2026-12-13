/** @file Durable account-scoped deletion progress, acknowledgement and recovery guidance. */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { useCallback, useState } from 'react';

const STORAGE_KEY = '@calibrate/account-deletion-cleanup-notice/v1';

export type AccountDeletionCleanupNotice = {
    version: 1;
    /** Legacy notices predate pending responses and are always for completed deletion. */
    outcome?: 'unknown' | 'pending' | 'completed';
    scope?: { serverUrl: string; userId: number };
    resume?: boolean;
    watchCleanupRequired: boolean;
    appDataCleanupRequired: boolean;
    credentialCleanupRequired: boolean;
};

function isNotice(value: unknown): value is AccountDeletionCleanupNotice {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const notice = value as Partial<AccountDeletionCleanupNotice>;
    if (notice.outcome !== undefined && !['unknown', 'pending', 'completed'].includes(notice.outcome)) return false;
    if (notice.scope !== undefined && (!notice.scope || typeof notice.scope.serverUrl !== 'string'
        || !Number.isSafeInteger(notice.scope.userId) || notice.scope.userId <= 0)) return false;
    if (notice.outcome === undefined && notice.scope !== undefined) return false;
    if (notice.resume !== undefined && (notice.resume !== true || !notice.scope ||
        (notice.outcome !== 'pending' && notice.outcome !== 'completed'))) return false;
    return notice.version === 1
        && typeof notice.watchCleanupRequired === 'boolean'
        && typeof notice.appDataCleanupRequired === 'boolean'
        && typeof notice.credentialCleanupRequired === 'boolean';
}

/** Loads pending device-cleanup guidance and removes malformed stored notices. */
export async function readAccountDeletionCleanupNotice(): Promise<AccountDeletionCleanupNotice | null> {
    const encoded = await AsyncStorage.getItem(STORAGE_KEY);
    if (!encoded) return null;
    try {
        const notice = JSON.parse(encoded) as unknown;
        if (isNotice(notice)) return notice;
    } catch {
        // Invalid state is removed below rather than shown as recovery guidance.
    }
    await AsyncStorage.removeItem(STORAGE_KEY);
    return null;
}

/** Persists cleanup work that must remain visible after account deletion signs the user out. */
export async function writeAccountDeletionCleanupNotice(notice: AccountDeletionCleanupNotice): Promise<void> {
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(notice));
}

/** A cleanup notice is durable until the user explicitly acknowledges its recovery steps. */
export async function clearAccountDeletionCleanupNotice(): Promise<void> {
    await AsyncStorage.removeItem(STORAGE_KEY);
}

/** Keep recovery guidance visible after sign-out, even when persistent storage becomes unavailable. */
export function useAccountDeletionNotice() {
    const [accountDeletionCleanupNotice, setAccountDeletionCleanupNotice] = useState<AccountDeletionCleanupNotice | null>(null);
    const persistAccountDeletionCleanupNotice = useCallback(async (notice: AccountDeletionCleanupNotice) => {
        setAccountDeletionCleanupNotice(notice);
        await writeAccountDeletionCleanupNotice(notice);
    }, []);
    const acknowledgeAccountDeletionCleanupNotice = useCallback(async () => {
        await clearAccountDeletionCleanupNotice();
        setAccountDeletionCleanupNotice(null);
    }, []);
    return { accountDeletionCleanupNotice, setAccountDeletionCleanupNotice, persistAccountDeletionCleanupNotice, acknowledgeAccountDeletionCleanupNotice };
}

/** Label requests without implying that revocation or lost connectivity confirms deletion. */
export function deletionNoticeTitle(notice: AccountDeletionCleanupNotice): string {
    if (notice.outcome === 'unknown') return 'Deletion could not be confirmed';
    if (notice.outcome === 'pending') return 'Deletion request accepted';
    return 'Account deleted';
}

export const UNKNOWN_DELETION_MESSAGE = 'We could not confirm whether deletion started. Keep your local data until you know the outcome. Reconnect and check your account. If you cannot sign in, contact your server administrator or privacy@calibratehealth.app for hosted accounts.';

/** Builds platform-specific recovery instructions for watch, app-data, or credential cleanup failures. */
export function accountDeletionCleanupGuidance(
    notice: AccountDeletionCleanupNotice,
    platform: string = Platform.OS
): string {
    if (notice.outcome === 'unknown') return UNKNOWN_DELETION_MESSAGE;
    const guidance = [];
    if (notice.outcome === 'pending') {
        guidance.push('Access has been revoked. The server will retry automatically until deletion finishes. You do not need to submit another request.');
    } else {
        guidance.push(notice.credentialCleanupRequired || notice.resume ? 'Your account was deleted.' : 'Your account was deleted and this device was signed out.');
    }
    if (notice.resume) guidance.push('If cleanup is interrupted, reopen Calibrate to finish clearing local data.');
    if (notice.watchCleanupRequired) {
        guidance.push('Open Calibrate on the watch and choose Disconnect this watch.');
    }
    if (notice.appDataCleanupRequired || notice.credentialCleanupRequired) {
        if (platform === 'web') guidance.push('Before signing in again, clear site data for this server in your browser settings.');
        else if (platform === 'ios') guidance.push('Before signing in again, delete (do not offload) and reinstall Calibrate to clear its local app data.');
        else guidance.push('Before signing in again, open Android Settings and clear Calibrate app data.');
    }
    return guidance.join(' ');
}

/** Prevent any new authenticated account scope until the user confirms local recovery is complete. */
export function assertAccountDeletionCleanupAcknowledged(
    notice: AccountDeletionCleanupNotice | null
): void {
    if (notice) {
        throw new Error('Review the account deletion notice before continuing.');
    }
}
