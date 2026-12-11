import '@testing-library/jest-dom/vitest';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { AccountsSkeleton } from '@/app/(main)/accounts/accounts-skeleton';
import { AccountSkeleton } from '@/app/(main)/account/account-skeleton';
import { PersonasPageSkeleton } from '@/app/(main)/personas/page-skeleton';
import { PostDetailSkeleton } from '@/app/(main)/posts/[id]/post-detail-skeleton';
import { NewPostSkeleton } from '@/app/(main)/posts/new/new-post-skeleton';
import { ReviewSkeleton } from '@/app/(main)/posts/review/review-skeleton';
import { ScriptsSkeleton } from '@/app/(main)/posts/scripts/scripts-skeleton';
import { RecipesSkeleton } from '@/app/recipes/recipes-skeleton';
import { BoneyardSkeleton } from '../boneyard-skeleton';

const CASES: Array<{ route: string; Skeleton: () => React.JSX.Element }> = [
  { route: 'accounts', Skeleton: AccountsSkeleton },
  { route: 'account', Skeleton: AccountSkeleton },
  { route: 'personas', Skeleton: PersonasPageSkeleton },
  { route: 'post-detail', Skeleton: PostDetailSkeleton },
  { route: 'new-post', Skeleton: NewPostSkeleton },
  { route: 'posts-review', Skeleton: ReviewSkeleton },
  { route: 'posts-scripts', Skeleton: ScriptsSkeleton },
  { route: 'recipes', Skeleton: RecipesSkeleton },
];

describe('hand-written route skeletons', () => {
  for (const { route, Skeleton } of CASES) {
    it(`draws the ${route} fallback with busy semantics`, () => {
      const { container } = render(<Skeleton />);
      const root = container.querySelector(`[data-route-loading="${route}"]`);

      expect(root).toHaveAttribute('aria-busy', 'true');
      expect(root?.querySelectorAll('.skeleton-shimmer').length ?? 0).toBeGreaterThan(0);
    });
  }
});

describe('BoneyardSkeleton', () => {
  it('shows the fallback when no bones were captured for the name', () => {
    render(
      <BoneyardSkeleton name={'not-captured-yet' as never} loading fallback={<p>fallback body</p>}>
        <p>real body</p>
      </BoneyardSkeleton>,
    );

    expect(screen.getByText('fallback body')).toBeInTheDocument();
    expect(screen.queryByText('real body')).not.toBeInTheDocument();
  });

  it('renders the children once loading ends', () => {
    render(
      <BoneyardSkeleton name="accounts" loading={false} fallback={<p>fallback body</p>}>
        <p>real body</p>
      </BoneyardSkeleton>,
    );

    expect(screen.getByText('real body')).toBeInTheDocument();
    expect(screen.queryByText('fallback body')).not.toBeInTheDocument();
  });
});
