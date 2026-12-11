export interface PostsLoadingState {
  showPageSkeleton: boolean;
  rangePending: boolean;
  dayCardsPending: boolean;
}

export function postsLoadingState(input: {
  rangeIsLoading: boolean;
  rangeIsPlaceholder: boolean;
  joinsIsLoading: boolean;
  checkAnyPost: boolean;
  anyPostQueryIsLoading: boolean;
  accountsLoading: boolean;
  selectedSlotCount: number;
}): PostsLoadingState {
  const pending =
    input.rangeIsLoading ||
    input.joinsIsLoading ||
    (input.checkAnyPost && input.anyPostQueryIsLoading);
  const showPageSkeleton = pending && !input.rangeIsPlaceholder;
  const rangePending = input.rangeIsPlaceholder;
  const dayCardsPending =
    input.rangeIsPlaceholder || (input.accountsLoading && input.selectedSlotCount > 0);
  return { showPageSkeleton, rangePending, dayCardsPending };
}
