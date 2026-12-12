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

const CASES: Array<{ route: string; Skeleton: () => React.JSX.Element; shimmers: number; rootClass: string }> = [
  { route: 'accounts', Skeleton: AccountsSkeleton, shimmers: 41, rootClass: 'mx-auto flex w-full max-w-375 flex-col gap-5 lg:gap-6' },
  { route: 'account', Skeleton: AccountSkeleton, shimmers: 10, rootClass: 'mx-auto w-full max-w-2xl' },
  { route: 'personas', Skeleton: PersonasPageSkeleton, shimmers: 17, rootClass: 'space-y-8' },
  { route: 'post-detail', Skeleton: PostDetailSkeleton, shimmers: 12, rootClass: 'mx-auto w-full max-w-4xl space-y-6' },
  { route: 'new-post', Skeleton: NewPostSkeleton, shimmers: 17, rootClass: 'mx-auto flex w-full max-w-6xl flex-col gap-5' },
  { route: 'posts-review', Skeleton: ReviewSkeleton, shimmers: 8, rootClass: 'mx-auto max-w-6xl space-y-6 pb-24 md:pb-0' },
  { route: 'posts-scripts', Skeleton: ScriptsSkeleton, shimmers: 11, rootClass: 'mx-auto max-w-3xl space-y-6 pb-24 md:pb-0' },
  { route: 'recipes', Skeleton: RecipesSkeleton, shimmers: 15, rootClass: 'mx-auto flex w-full max-w-375 flex-col gap-8 lg:gap-10' },
];

describe('hand-written route skeletons', () => {
  for (const { route, Skeleton, shimmers, rootClass } of CASES) {
    it(`draws the ${route} fallback with busy semantics`, () => {
      const { container } = render(<Skeleton />);
      const root = container.querySelector(`[data-route-loading="${route}"]`);

      expect(root).toHaveAttribute('aria-busy', 'true');
      expect(root).toHaveAttribute('aria-live', 'polite');
      expect(root?.className).toBe(rootClass);
      const blocks = [...(root?.querySelectorAll('.skeleton-shimmer') ?? [])];
      expect(blocks).toHaveLength(shimmers);
      for (const block of blocks) {
        expect(block.className.split(/\s+/).filter(Boolean).length).toBeGreaterThanOrEqual(3);
      }
    });
  }
});

describe('BoneyardSkeleton', () => {
  it('shows the fallback when the name has no captured bones', () => {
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
