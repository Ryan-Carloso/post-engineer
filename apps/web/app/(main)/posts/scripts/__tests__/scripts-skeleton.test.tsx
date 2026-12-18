import '@testing-library/jest-dom/vitest';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import { ScriptsListSkeleton, ScriptsSkeleton } from '../scripts-skeleton';

describe('ScriptsListSkeleton', () => {
  it('renders two busy shimmer cards with the given accessible label', () => {
    const { container } = render(<ScriptsListSkeleton label="Loading scripts" />);
    expect(screen.getByTestId('scripts-loading')).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByTestId('scripts-loading')).toHaveAttribute('aria-label', 'Loading scripts');
    expect(container.querySelectorAll('.skeleton-shimmer')).toHaveLength(2);
  });
});

describe('ScriptsSkeleton', () => {
  it('renders the route loading frame', () => {
    const { container } = render(<ScriptsSkeleton />);
    expect(container.querySelector('[data-route-loading="posts-scripts"]')).not.toBeNull();
  });
});
