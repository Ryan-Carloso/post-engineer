import '@testing-library/jest-dom/vitest';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import { GateSkeleton, ReviewDeckSkeleton, ReviewSkeleton } from '../review-skeleton';

describe('GateSkeleton', () => {
  it('renders two busy shimmer cards', () => {
    const { container } = render(<GateSkeleton />);
    expect(screen.getByTestId('gate-loading')).toHaveAttribute('aria-busy', 'true');
    expect(container.querySelectorAll('.skeleton-shimmer')).toHaveLength(2);
  });
});

describe('ReviewDeckSkeleton', () => {
  it('renders the deck shimmer stack', () => {
    const { container } = render(<ReviewDeckSkeleton />);
    expect(screen.getByTestId('review-loading')).toHaveAttribute('aria-busy', 'true');
    expect(container.querySelectorAll('.skeleton-shimmer')).toHaveLength(3);
  });
});

describe('ReviewSkeleton', () => {
  it('renders the route loading frame', () => {
    const { container } = render(<ReviewSkeleton />);
    expect(container.querySelector('[data-route-loading="posts-review"]')).not.toBeNull();
  });
});
