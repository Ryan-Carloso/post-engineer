export interface PostsLoadingState {
  showPageSkeleton: boolean;
  rangePending: boolean;
}

export function postsLoadingState(input: {
  rangeIsLoading: boolean;
  rangeIsPlaceholder: boolean;
  joinsIsLoading: boolean;
  checkAnyPost: boolean;
  anyPostQueryIsLoading: boolean;
}): PostsLoadingState {
  const pending =
    input.rangeIsLoading ||
    input.joinsIsLoading ||
    (input.checkAnyPost && input.anyPostQueryIsLoading);
  return {
    showPageSkeleton: pending && !input.rangeIsPlaceholder,
    rangePending: input.rangeIsPlaceholder,
  };
}
