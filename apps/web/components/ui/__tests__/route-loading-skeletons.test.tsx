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
import PostsLoading from '@/app/(main)/posts/loading';
import { I18nProvider } from '@/lib/i18n/provider';
import { SkeletonParagraph, SkeletonTitle } from '../skeleton-blocks';

const CASES: Array<{ name: string; route: string; Loading: () => React.JSX.Element }> = [
  { name: 'accounts', route: 'accounts', Loading: AccountsLoading },
  { name: 'account', route: 'account', Loading: AccountLoading },
  { name: 'personas', route: 'personas', Loading: PersonasLoading },
  { name: 'post-detail', route: 'post-detail', Loading: PostDetailLoading },
  { name: 'new-post', route: 'new-post', Loading: NewPostLoading },
  { name: 'posts-review', route: 'posts-review', Loading: ReviewLoading },
  { name: 'posts-scripts', route: 'posts-scripts', Loading: ScriptsLoading },
  { name: 'recipes', route: 'recipes', Loading: RecipesLoading },
  { name: 'posts-calendar', route: 'posts-calendar', Loading: PostsLoading },
];

describe('route loading screens', () => {
  for (const { name, route, Loading } of CASES) {
    it(`renders the captured ${name} skeleton as the route fallback`, () => {
      const { container } = render(
        <I18nProvider>
          <Loading />
        </I18nProvider>,
      );
      const host = container.querySelector(`[data-boneyard="${name}"]`);

      expect(host).not.toBeNull();
      expect(host).toHaveAttribute('aria-busy', 'true');
      const bones = host?.querySelectorAll('[data-boneyard-overlay] > div > div').length ?? 0;
      expect(bones).toBeGreaterThan(0);
      expect(host?.querySelector(`[data-route-loading="${route}"]`)).toBeNull();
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
