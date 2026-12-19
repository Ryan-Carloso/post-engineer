import { describe, expect, it } from 'vitest';
import { postsLoadingState } from '../loading-state';

const loaded = {
  rangeIsLoading: false,
  rangeIsPlaceholder: false,
  joinsIsLoading: false,
  checkAnyPost: false,
  anyPostQueryIsLoading: false,
  accountsLoading: false,
  selectedSlotCount: 0,
};

describe('postsLoadingState', () => {
  it('shows the page loading state until the calendar range has loaded', () => {
    expect(postsLoadingState({ ...loaded, rangeIsLoading: true }).pageLoading).toBe(true);
    expect(postsLoadingState({ ...loaded, checkAnyPost: true, anyPostQueryIsLoading: true }).pageLoading).toBe(true);
  });

  it('keeps the calendar mounted while the joins load and defers only the day cards', () => {
    const state = postsLoadingState({ ...loaded, joinsIsLoading: true, selectedSlotCount: 2 });
    expect(state.pageLoading).toBe(false);
    expect(state.dayCardsPending).toBe(true);
  });

  it('keeps the calendar frame when the next month is placeholder data', () => {
    const state = postsLoadingState({ ...loaded, rangeIsPlaceholder: true });
    expect(state.pageLoading).toBe(false);
    expect(state.rangePending).toBe(true);
  });

  it('clears the pending month once placeholder data is replaced by real data', () => {
    expect(postsLoadingState({ ...loaded, rangeIsPlaceholder: true }).rangePending).toBe(true);
    expect(postsLoadingState({ ...loaded, rangeIsPlaceholder: false })).toEqual({
      pageLoading: false,
      rangePending: false,
      dayCardsPending: false,
    });
  });

  it('defers the day cards while account labels load, without the page loading state', () => {
    const state = postsLoadingState({ ...loaded, accountsLoading: true, selectedSlotCount: 2 });
    expect(state.dayCardsPending).toBe(true);
    expect(state.pageLoading).toBe(false);
  });

  it('shows the empty day state instead of a card loading state when no slot is selected', () => {
    const state = postsLoadingState({ ...loaded, accountsLoading: true, selectedSlotCount: 0 });
    expect(state.dayCardsPending).toBe(false);
  });

  it('ignores the any-post read when the month already has posts', () => {
    expect(postsLoadingState({ ...loaded, checkAnyPost: false, anyPostQueryIsLoading: true }).pageLoading).toBe(false);
  });
});
