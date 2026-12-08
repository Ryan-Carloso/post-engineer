import '@testing-library/jest-dom/vitest';
import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import AccountsLoading from '@/app/(main)/accounts/loading';
import AccountLoading from '@/app/(main)/account/loading';
import PersonasLoading from '@/app/(main)/personas/loading';
import PostDetailLoading from '@/app/(main)/posts/[id]/loading';
import NewPostLoading from '@/app/(main)/posts/new/loading';
import ReviewLoading from '@/app/(main)/posts/review/loading';
import ScriptsLoading from '@/app/(main)/posts/scripts/loading';
import RecipesLoading from '@/app/recipes/loading';
import { SkeletonParagraph, SkeletonTitle } from '../skeleton-blocks';

const CASES: Array<{ route: string; Skeleton: () => React.JSX.Element }> = [
  { route: 'accounts', Skeleton: AccountsLoading },
  { route: 'account', Skeleton: AccountLoading },
  { route: 'personas', Skeleton: PersonasLoading },
  { route: 'post-detail', Skeleton: PostDetailLoading },
  { route: 'new-post', Skeleton: NewPostLoading },
  { route: 'posts-review', Skeleton: ReviewLoading },
  { route: 'posts-scripts', Skeleton: ScriptsLoading },
  { route: 'recipes', Skeleton: RecipesLoading },
];

describe('route loading skeletons', () => {
  for (const { route, Skeleton } of CASES) {
    it(`keeps the ${route} route busy with a shimmering shape`, () => {
      const { container } = render(<Skeleton />);
      const root = container.querySelector(`[data-route-loading="${route}"]`);

      expect(root).not.toBeNull();
      expect(root).toHaveAttribute('aria-busy', 'true');
      expect(root?.querySelectorAll('.skeleton-shimmer').length ?? 0).toBeGreaterThan(0);
    });
  }
});

describe('skeleton blocks', () => {
  it('draws the title with an optional icon tile and a paragraph of the asked length', () => {
    const { container, rerender } = render(<SkeletonTitle icon />);
    expect(container.querySelectorAll('.skeleton-shimmer')).toHaveLength(3);

    rerender(
      <div>
        <SkeletonTitle />
        <SkeletonParagraph lines={4} />
      </div>,
    );
    expect(container.querySelectorAll('.skeleton-shimmer')).toHaveLength(6);
  });
});
