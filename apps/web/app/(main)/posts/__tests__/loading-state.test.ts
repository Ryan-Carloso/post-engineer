import { describe, expect, it } from 'vitest';
import { postsLoadingState } from '../loading-state';

const loaded = {
  rangeIsLoading: false,
  rangeIsPlaceholder: false,
  joinsIsLoading: false,
  checkAnyPost: false,
  anyPostQueryIsLoading: false,
};

describe('postsLoadingState', () => {
  it('shows the skeleton until the calendar and its joins have loaded', () => {
    expect(postsLoadingState({ ...loaded, rangeIsLoading: true }).showPageSkeleton).toBe(true);
    expect(postsLoadingState({ ...loaded, joinsIsLoading: true }).showPageSkeleton).toBe(true);
    expect(postsLoadingState({ ...loaded, checkAnyPost: true, anyPostQueryIsLoading: true }).showPageSkeleton).toBe(true);
  });

  it('keeps the calendar frame when the next month is placeholder data', () => {
    const state = postsLoadingState({ ...loaded, rangeIsPlaceholder: true });
    expect(state.showPageSkeleton).toBe(false);
    expect(state.rangePending).toBe(true);
  });

  it('does not treat stale placeholder data as a pending month once real data arrives', () => {
    expect(postsLoadingState(loaded)).toEqual({ showPageSkeleton: false, rangePending: false });
  });

  it('ignores the any-post read when the month already has posts', () => {
    expect(postsLoadingState({ ...loaded, checkAnyPost: false, anyPostQueryIsLoading: true }).showPageSkeleton).toBe(false);
  });
});
