import '@testing-library/jest-dom/vitest';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { vi } from 'vitest';

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({ t: (key: string) => key, locale: 'en' }),
}));

import { CalendarLoadingSkeleton, DayCardsSkeleton, DayPostsSkeleton } from '../loading-skeleton';

describe('CalendarLoadingSkeleton', () => {
  it('renders a fixed six-week grid with no state input', () => {
    const { container } = render(<CalendarLoadingSkeleton />);
    expect(container.querySelectorAll('[data-skeleton-day]')).toHaveLength(42);
    expect(screen.getByText('posts.loadingPosts')).toBeInTheDocument();
  });
});

describe('DayCardsSkeleton', () => {
  it('renders a fixed number of day cards', () => {
    const { container } = render(<DayCardsSkeleton />);
    expect(container.querySelectorAll('[data-skeleton-day-card]')).toHaveLength(2);
  });
});

describe('DayPostsSkeleton', () => {
  it('announces loading accessibly with shimmer cards', () => {
    const { container } = render(<DayPostsSkeleton />);
    expect(screen.getByRole('status')).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByText('posts.loadingPosts')).toHaveClass('sr-only');
    expect(container.querySelectorAll('.skeleton-shimmer')).toHaveLength(2);
  });
});
