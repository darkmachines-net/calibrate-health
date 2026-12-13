/** @file Relaunch recovery checks for lost responses, account isolation and accepted web/native cleanup. */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { clearOfflineOutboxAccountData } from '../offline/accountCleanup';
import { clearOnboardingDraft } from '../onboarding/draftStorage';
import { matchesOfflineOwner } from '../auth/offlineWorkspace';
import { readAccountDeletionCleanupNotice, writeAccountDeletionCleanupNotice } from './accountDeletionNotice';
import { restoreDeletionNotice } from './restoreDeletionNotice';

jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('../offline/accountCleanup', () => ({ clearOfflineOutboxAccountData: jest.fn(async () => undefined) }));
jest.mock('../onboarding/draftStorage', () => ({ clearOnboardingDraft: jest.fn(async () => undefined) }));
jest.mock('../auth/offlineWorkspace', () => ({ matchesOfflineOwner: jest.fn(async () => true) }));

const serverUrl = 'https://health.example';
const scope = { serverUrl, userId: 7 };
const flags = { version: 1 as const, scope, appDataCleanupRequired: false, credentialCleanupRequired: false, watchCleanupRequired: false };
const session = jest.fn(async () => undefined);
const health = jest.fn(async () => undefined);
const wear = jest.fn(async () => undefined);
const launch = (server = serverUrl) => restoreDeletionNotice(server, () => true, session, health, wear);

beforeEach(async () => {
    jest.clearAllMocks();
    await AsyncStorage.clear();
});

it('preserves an unknown outcome across launch without assuming revocation confirms deletion', async () => {
    await writeAccountDeletionCleanupNotice({ ...flags, outcome: 'unknown' });
    expect(await launch()).toEqual({ ...flags, outcome: 'unknown' });
    expect(session).not.toHaveBeenCalled();
    expect(clearOfflineOutboxAccountData).not.toHaveBeenCalled();
    expect(health).not.toHaveBeenCalled();
    expect(wear).not.toHaveBeenCalled();
});

it.each(['pending', 'completed'] as const)('resumes interrupted %s cleanup once for its original server and account', async outcome => {
    await writeAccountDeletionCleanupNotice({ ...flags, outcome, resume: true });
    expect(await launch('https://other.example')).toBeNull();
    jest.mocked(matchesOfflineOwner).mockResolvedValueOnce(false);
    expect(await launch()).toBeNull();
    expect(session).not.toHaveBeenCalled();
    expect(health).not.toHaveBeenCalled();
    expect(await launch()).toEqual({ ...flags, outcome });
    expect(await readAccountDeletionCleanupNotice()).toEqual({ ...flags, outcome });
    expect(await launch()).toEqual({ ...flags, outcome });
    for (const cleanup of [clearOfflineOutboxAccountData, clearOnboardingDraft, health, wear]) {
        expect(cleanup).toHaveBeenCalledTimes(1);
        expect(cleanup).toHaveBeenCalledWith(serverUrl, 7);
    }
    expect(session).toHaveBeenCalledTimes(1);
});
