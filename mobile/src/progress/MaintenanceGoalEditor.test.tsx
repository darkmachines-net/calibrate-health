/** @file Reviewed maintenance edits preserve saved precision and require a fresh review after a conflict. */

import type { ReactNode } from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError, type GoalStatus } from '@calibrate/api-client';
import { MaintenanceGoalEditor } from './MaintenanceGoalEditor';
import { goalStatusQueryKey } from './useGoalStatus';

// A cold Windows run can spend over five seconds loading the native form on first render.
jest.setTimeout(20_000);

const mockApi = { editMaintenanceGoal: jest.fn(), transitionGoal: jest.fn() };
let mockQueued = false;
let mockId = 0;
jest.mock('expo-crypto', () => ({ randomUUID: () => 'review-' + ++mockId }));
jest.mock('@expo/vector-icons/Ionicons', () => () => null);
jest.mock('../auth/AuthContext', () => ({ useAuth: () => ({ api: mockApi }) }));
jest.mock('../components/BottomSheetModal', () => ({ BottomSheetModal: ({ children }: { children: ReactNode }) => children }));
jest.mock('../components/AsyncStateBoundary', () => ({ useOnlineStatus: () => true }));
jest.mock('../hooks/useConfirmDiscardNavigation', () => ({ useConfirmDiscardNavigation: () => ({}) }));
jest.mock('../offline/usePendingWeightMutation', () => ({ usePendingWeightMutation: () => false }));
jest.mock('../offline/provider', () => ({
    useOfflineOutbox: () => ({
        mutations: mockQueued ? [{}] : [],
        withOutbox: (run: (enqueue: undefined, mustQueue: boolean) => unknown) => run(undefined, false)
    })
}));

const range = { target_weight_grams: 80000, lower_weight_grams: 79250, upper_weight_grams: 81250 };
const status: GoalStatus = {
    expected_version: 'a'.repeat(64),
    goal: { id: 7, daily_deficit: 0, target_weight_grams: 80000, completed_on: null },
    weight_unit: 'KG', tracking: true, starting_weight_grams: 80000, trend: null, evidence: 'insufficient',
    maintenance: { range, status: 'insufficient', offset_kcal: 0, return_to_neutral: false },
    recovery_range: null, target_kcal: 2200, budget_options: [{ offset_kcal: 0, target_kcal: 2200 }], pace_options: []
};

async function setup() {
    const client = new QueryClient({ defaultOptions: { mutations: { retry: false, gcTime: Infinity } } });
    const close = jest.fn();
    const editor = (snapshot: GoalStatus) => (
        <QueryClientProvider client={client}>
            <MaintenanceGoalEditor status={snapshot} intent="edit" onClose={close} />
        </QueryClientProvider>
    );
    const view = await render(editor(status));
    const confirm = () => view.getByRole('button', { name: 'Confirm change' });
    return { view, confirm, close, client, editor };
}

beforeEach(() => {
    jest.clearAllMocks();
    mockQueued = false;
    mockId = 0;
    mockApi.editMaintenanceGoal.mockReset().mockResolvedValue({ goal_id: 7 });
});

test('recentering keeps asymmetric bounds and retries an uncertain save with the same operation ID', async () => {
    mockApi.editMaintenanceGoal.mockRejectedValueOnce(new TypeError('Network unavailable'));
    const { view, confirm, close } = await setup();
    await fireEvent.changeText(view.getByLabelText('Target weight (kg)'), '81');
    await fireEvent.press(confirm());
    await view.findByRole('alert');
    expect(confirm()).toBeEnabled();
    expect(close).not.toHaveBeenCalled();
    await fireEvent.press(confirm());
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    const reviewed = [7, {
        expected_version: status.expected_version,
        target_weight_grams: 81000, lower_weight_grams: 80250, upper_weight_grams: 82250
    }, 'review-1'];
    expect(mockApi.editMaintenanceGoal.mock.calls).toEqual([reviewed, reviewed]);
    expect(mockApi.transitionGoal).not.toHaveBeenCalled();
});

test('a background refetch cannot silently replace the reviewed version and a conflict blocks resubmission', async () => {
    mockApi.editMaintenanceGoal.mockRejectedValueOnce(new ApiError('Changed', 409, { code: 'GOAL_PLAN_CHANGED' }));
    const { view, confirm, close, client, editor } = await setup();
    const invalidate = jest.spyOn(client, 'invalidateQueries');
    await view.rerender(editor({ ...status, expected_version: 'b'.repeat(64) }));
    await fireEvent.press(confirm());
    await view.findByText(/Your plan changed/);
    expect(mockApi.editMaintenanceGoal).toHaveBeenCalledWith(7, {
        expected_version: status.expected_version, ...range
    }, 'review-1');
    expect(invalidate).toHaveBeenCalledWith({ queryKey: goalStatusQueryKey });
    expect(confirm()).toBeDisabled();
    expect(close).not.toHaveBeenCalled();
});

test('pending tracking changes must sync before a maintenance edit', async () => {
    mockQueued = true;
    const { view, confirm } = await setup();
    expect(view.getByText(/sync your saved tracking changes/)).toBeTruthy();
    expect(confirm()).toBeDisabled();
    expect(mockApi.editMaintenanceGoal).not.toHaveBeenCalled();
});
