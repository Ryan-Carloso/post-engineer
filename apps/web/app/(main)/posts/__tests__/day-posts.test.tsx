import '@testing-library/jest-dom/vitest';
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { vi } from 'vitest';

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({ t: (key: string) => key, locale: 'en' }),
}));

import { DayPosts } from '../day-posts';
import type { PostJoins } from '../post-joins';
import type { ScheduledSlot } from '@/lib/api';

const joins: PostJoins = {
  scheduleById: new Map(),
  personaNameById: new Map(),
  personaPhotoById: new Map(),
  accountOptions: [],
  isLoading: false,
  isError: false,
  accountsLoading: false,
  accountsError: false,
  refetch: () => undefined,
};

const slot: ScheduledSlot = {
  id: 'slot-1',
  scheduleId: 's1',
  slotAt: '2030-06-05T12:00:00.000Z',
  status: 'ready',
  title: 'Held topic',
};

describe('DayPosts', () => {
  it('shows card skeletons while the month is pending, never the empty state', () => {
    render(
      <DayPosts isLoading slots={[]} joins={joins} hasAccess empty={<p>empty state</p>} />,
    );
    expect(screen.getByRole('status')).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByText('posts.loadingPosts')).toHaveClass('sr-only');
    expect(screen.queryByText('empty state')).not.toBeInTheDocument();
    expect(document.querySelectorAll('.skeleton-shimmer')).toHaveLength(2);
  });

  it('renders the empty state for a loaded day without posts', () => {
    render(<DayPosts isLoading={false} slots={[]} joins={joins} hasAccess empty={<p>empty state</p>} />);
    expect(screen.getByText('empty state')).toBeInTheDocument();
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();
  });

  it('shows an inline accounts error with retry above the cards, keeping the cards', () => {
    const onRetryAccounts = vi.fn();
    render(
      <DayPosts
        isLoading={false}
        slots={[slot]}
        joins={joins}
        hasAccess
        empty={<p>empty state</p>}
        accountsError
        onRetryAccounts={onRetryAccounts}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('posts.loadErrorAccounts');
    expect(screen.getAllByRole('link')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'posts.loadErrorRetry' }));
    expect(onRetryAccounts).toHaveBeenCalledTimes(1);
  });

  it('renders one card per slot', () => {
    render(<DayPosts isLoading={false} slots={[slot]} joins={joins} hasAccess empty={<p>empty state</p>} />);
    expect(screen.queryByText('empty state')).not.toBeInTheDocument();
    expect(screen.getAllByRole('link')).toHaveLength(1);
  });
});
