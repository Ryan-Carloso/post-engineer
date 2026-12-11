import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';

vi.mock('@/lib/i18n/provider', () => {
  function I18nProvider({ children }: { children: ReactNode }) {
    return <>{children}</>;
  }
  I18nProvider.displayName = 'I18nProvider';
  const useI18n = vi.fn(() => ({ t: (key: string) => key, locale: 'en', setLocale: vi.fn() }));
  return { useI18n, I18nProvider };
});

import { DayEmptyState } from '../day-section';

describe('DayEmptyState', () => {
  it('offers to clear the filters when a filter empties the day', async () => {
    const user = userEvent.setup();
    const onClearFilters = vi.fn();
    render(<DayEmptyState reason="filter" monthLabel="June 2030" onClearFilters={onClearFilters} />);
    expect(screen.getByText('posts.filterMonthEmptyTitle')).toBeInTheDocument();
    expect(screen.getByText('posts.filterEmptyHint')).toBeInTheDocument();
    const button = screen.getByRole('button', { name: 'posts.clearFilters' });
    expect(button.className).toContain('gap-1.5');
    await user.click(button);
    expect(onClearFilters).toHaveBeenCalledTimes(1);
  });

  it('offers a compact New post button when the whole month is empty', () => {
    render(<DayEmptyState reason="month" monthLabel="June 2030" onClearFilters={vi.fn()} />);
    expect(screen.getByText('posts.calendarMonthEmptyTitle')).toBeInTheDocument();
    expect(screen.getByText('posts.calendarMonthEmptyHint')).toBeInTheDocument();
    const link = screen.getByRole('link', { name: 'posts.newPostAction' });
    expect(link).toHaveAttribute('href', '/posts/new');
    expect(link.className).toContain('h-8');
    expect(link.className).toContain('min-w-0');
    expect(link.className).toContain('px-2');
    expect(link.className).toContain('text-xs');
  });

  it('offers New post when one day is empty', () => {
    render(<DayEmptyState reason="day" monthLabel="June 2030" onClearFilters={vi.fn()} />);
    expect(screen.getByText('posts.calendarDayNone')).toBeInTheDocument();
    expect(screen.getByText('posts.calendarDayNoneHint')).toBeInTheDocument();
    const link = screen.getByRole('link', { name: 'posts.newPostAction' });
    expect(link).toHaveAttribute('href', '/posts/new');
    expect(link.className).toContain('h-9');
  });
});
