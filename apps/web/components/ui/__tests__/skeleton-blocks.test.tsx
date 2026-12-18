import '@testing-library/jest-dom/vitest';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import { PersonaAvatarImageSkeleton, SkeletonStack, SocialAccountsSkeleton } from '../skeleton-blocks';

describe('PersonaAvatarImageSkeleton', () => {
  it('renders the absolute shimmer overlay', () => {
    render(<PersonaAvatarImageSkeleton />);
    expect(screen.getByTestId('persona-avatar-skeleton')).toHaveClass('skeleton-shimmer');
  });
});

describe('SocialAccountsSkeleton', () => {
  it('renders four busy account card placeholders', () => {
    const { container } = render(<SocialAccountsSkeleton />);
    const busy = container.querySelector('[aria-busy="true"]');
    expect(busy).not.toBeNull();
    expect(container.querySelectorAll('.skeleton-shimmer')).toHaveLength(4);
  });
});

describe('SkeletonStack', () => {
  it('renders the gate variant blocks with its test id and spacing', () => {
    const { container } = render(
      <SkeletonStack count={2} blockClassName="skeleton-shimmer h-28 w-full rounded-2xl" className="space-y-2" testId="gate-loading" />,
    );
    const root = screen.getByTestId('gate-loading');
    expect(root).toHaveAttribute('aria-busy', 'true');
    expect(root).toHaveClass('space-y-2');
    expect(container.querySelectorAll('.skeleton-shimmer.h-28')).toHaveLength(2);
  });

  it('renders the labelled scripts variant blocks', () => {
    const { container } = render(
      <SkeletonStack count={2} blockClassName="skeleton-shimmer h-48 w-full rounded-2xl" testId="scripts-loading" label="Loading scripts" />,
    );
    const root = screen.getByTestId('scripts-loading');
    expect(root).toHaveAttribute('aria-label', 'Loading scripts');
    expect(root).toHaveClass('space-y-3');
    expect(container.querySelectorAll('.skeleton-shimmer.h-48')).toHaveLength(2);
  });

  it('renders the account rows variant blocks', () => {
    const { container } = render(
      <SkeletonStack count={3} blockClassName="h-16 animate-pulse rounded-xl bg-sunken" className="mt-4 space-y-3" />,
    );
    expect(container.querySelectorAll('.animate-pulse.h-16')).toHaveLength(3);
    expect(container.firstElementChild).toHaveClass('mt-4', 'space-y-3');
  });
});
