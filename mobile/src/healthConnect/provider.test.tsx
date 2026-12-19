/** @file Exercises native Health Connect sync ownership, consent and receipts through the mounted provider. */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { queueWearSyncInvalidation } from '../wear/syncInvalidation';
import { getHealthConnectConnection } from './native';
import { healthConnectLastSuccessStorageKey, healthConnectPreferencesStorageKey } from './preferences';
import { HealthConnectProvider, useHealthConnect } from './provider';
import { synchronizeHealthConnect, type HealthConnectSyncResult } from './sync';

jest.mock('@react-native-async-storage/async-storage', () =>
    require('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('../auth/AuthContext', () => ({ useAuth: () => mockSession }));
jest.mock('../wear/syncInvalidation', () => ({ queueWearSyncInvalidation: jest.fn() }));
jest.mock('./native', () => ({ getHealthConnectConnection: jest.fn() }));
jest.mock('./sync', () => ({
    synchronizeHealthConnect: jest.fn(),
    HealthConnectSyncCancelledError: class extends Error {}
}));

const user = { id: 7, timezone: 'America/Los_Angeles' };
const serverUrl = 'https://health.example';
const original = { user, serverUrl, api: {} };
let mockSession = original;
const sync = jest.mocked(synchronizeHealthConnect);
const lastSuccessKey = healthConnectLastSuccessStorageKey(serverUrl, user.id);
const receipt: HealthConnectSyncResult = {
    lastSuccessfulSyncAt: '2026-07-11T16:30:00Z', syncedFeatures: ['steps'], missingFeatures: ['exercise']
};

beforeEach(async () => {
    await AsyncStorage.clear();
    jest.clearAllMocks();
    mockSession = original;
    jest.mocked(getHealthConnectConnection).mockResolvedValue({
        availability: 'available', initialized: true, grantedFeatures: ['steps']
    });
    sync.mockReset().mockResolvedValue(receipt);
});

async function mountConnected(paused = false) {
    await AsyncStorage.setItem(healthConnectPreferencesStorageKey(serverUrl, user.id),
        JSON.stringify({ connected: true, paused }));
    const hook = await renderHook(useHealthConnect, { wrapper: HealthConnectProvider });
    await waitFor(() => expect(hook.result.current.isLoading).toBe(false));
    return hook;
}

test('a saved pause blocks imports until resume, then partial access records success and warns about missing access', async () => {
    const { result } = await mountConnected(true);
    await act(async () => result.current.sync());
    expect(sync).not.toHaveBeenCalled();
    await act(async () => result.current.setPaused(false));
    expect(sync).toHaveBeenCalledTimes(1);
    expect(sync).toHaveBeenCalledWith(expect.objectContaining({
        serverUrl, userId: user.id, timeZone: user.timezone, grantedFeatures: ['steps'],
        selection: expect.objectContaining({ weight: false })
    }));
    expect(result.current.syncError).toContain('exercise');
    expect(await AsyncStorage.getItem(lastSuccessKey)).toBe(receipt.lastSuccessfulSyncAt);
    expect(queueWearSyncInvalidation).toHaveBeenCalledWith({ serverOrigin: serverUrl, userId: user.id });
});

test.each([
    ['account', { ...original, user: { ...user, id: 8 } }],
    ['server', { ...original, serverUrl: 'https://other.example' }]
] as const)('a late sync after a %s switch cannot publish a receipt or notify the watch', async (_change, next) => {
    let finish!: (result: HealthConnectSyncResult) => void;
    sync.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    const { result, rerender } = await mountConnected();
    const { shouldContinue } = sync.mock.calls[0][0];
    expect(shouldContinue?.()).toBe(true);
    const joined = result.current.sync();
    expect(sync).toHaveBeenCalledTimes(1);

    mockSession = next;
    await rerender({});
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(shouldContinue?.()).toBe(false);
    await act(async () => {
        finish(receipt);
        await joined;
    });
    expect(result.current.connected).toBe(false);
    expect(result.current.lastSuccessfulSyncAt).toBeNull();
    expect(result.current.syncError).toBeNull();
    expect(await AsyncStorage.getItem(lastSuccessKey)).toBeNull();
    expect(await AsyncStorage.getItem(healthConnectLastSuccessStorageKey(next.serverUrl, next.user.id))).toBeNull();
    expect(queueWearSyncInvalidation).not.toHaveBeenCalled();
});
