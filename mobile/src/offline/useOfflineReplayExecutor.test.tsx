/** @file Dated metric receipts belong to the originating account and server, even across in-flight session changes. */

import { renderHook } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { saveOfflineWorkspace } from '../auth/offlineWorkspace';
import { createOutboxNamespace, OUTBOX_MUTATION_STATES, type QueuedMutation } from './queuedMutation';
import { useOfflineReplayExecutor } from './useOfflineReplayExecutor';

const serverUrl = 'https://health.example';
const original = { serverUrl, user: { id: 7 } };
let mockSession: { serverUrl: string; user: { id: number } | null };
const mockApi = { addMetric: jest.fn() };
jest.mock('../auth/AuthContext', () => ({ useAuth: () => ({ ...mockSession, api: mockApi }) }));
jest.mock('../auth/offlineWorkspace', () => ({ saveOfflineWorkspace: jest.fn() }));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn() }));

const payload = { date: '2026-07-11', weight: 82.5 };
const receipt = { id: 17, ...payload };
const mutation: QueuedMutation = {
    id: 'weight-operation', sequence: 1, namespace: createOutboxNamespace(serverUrl, 7),
    operation: 'metric.add', payload, state: OUTBOX_MUTATION_STATES.REPLAYING,
    attemptCount: 1, lastError: null, createdAt: 1, updatedAt: 2
};

async function setup() {
    mockSession = original;
    jest.clearAllMocks();
    const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
    const hook = await renderHook(useOfflineReplayExecutor, {
        wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
    });
    return { ...hook, client };
}

test('a confirmed replay updates and persists the current account workspace', async () => {
    const { result, client } = await setup();
    mockApi.addMetric.mockResolvedValueOnce(receipt);
    await result.current(mutation);
    expect(client.getQueryData(['mobile-metrics', payload.date])).toEqual([receipt]);
    expect(saveOfflineWorkspace).toHaveBeenCalledWith(serverUrl, original.user, client);
});

test.each([
    ['logout', { serverUrl, user: null }],
    ['account change', { serverUrl, user: { id: 8 } }],
    ['server change', { serverUrl: 'https://other.example', user: original.user }]
] as const)('%s blocks both late receipts and new attempts by the previous executor', async (_case, next) => {
    const { result, rerender, client } = await setup();
    let release!: (value: typeof receipt) => void;
    mockApi.addMetric.mockReturnValueOnce(new Promise(resolve => { release = resolve; }));
    const replay = result.current;
    const pending = replay(mutation);
    expect(mockApi.addMetric).toHaveBeenCalledWith(payload, mutation.id);
    mockSession = next;
    await rerender({});
    release(receipt);
    await expect(pending).rejects.toThrow('Offline account scope changed');
    await expect(replay(mutation)).rejects.toThrow('Offline account scope changed');
    expect(mockApi.addMetric).toHaveBeenCalledTimes(1);
    expect(client.getQueriesData({ queryKey: ['mobile-metrics'] })).toEqual([]);
    expect(saveOfflineWorkspace).not.toHaveBeenCalled();
});
