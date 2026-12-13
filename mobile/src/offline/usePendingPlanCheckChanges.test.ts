/** @file Verify Plan Check waits for tracking writes but ignores unrelated persisted operations. */

import { renderHook } from '@testing-library/react-native';
import { OFFLINE_MUTATION_OPERATIONS } from './mutationKinds';
import { usePendingPlanCheckChanges } from './usePendingPlanCheckChanges';

const mockMutations: Array<{ operation: string }> = [];
jest.mock('./provider', () => ({ useOfflineOutbox: () => ({ mutations: mockMutations }) }));

it.each(Object.values(OFFLINE_MUTATION_OPERATIONS))('hides Plan Check until %s clears the queue', async operation => {
    mockMutations.length = 0;
    const { result, rerender } = await renderHook(usePendingPlanCheckChanges);
    expect(result.current).toBe(false);
    mockMutations.push({ operation: 'unrelated.future-operation' }, { operation });
    await rerender(undefined);
    expect(result.current).toBe(true);
    mockMutations.pop();
    await rerender(undefined);
    expect(result.current).toBe(false);
});
