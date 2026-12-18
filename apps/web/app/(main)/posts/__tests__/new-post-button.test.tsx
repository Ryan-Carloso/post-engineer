import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';

vi.mock('@/lib/i18n/provider', () => {
  function I18nProvider({ children }: { children: ReactNode }) {
    return <>{children}</>;
  }
  I18nProvider.displayName = 'I18nProvider';
  const useI18n = vi.fn(() => ({ t: (key: string) => key, locale: 'en', setLocale: vi.fn() }));
  return { useI18n, I18nProvider };
});

import { NEW_POST_HREF, NewPostButton } from '../day-section';
import { postsCalendarStrings as postsCalendarStringsEn } from '@/lib/i18n/locales/en/posts-calendar';
import { postsCalendarStrings as postsCalendarStringsPt } from '@/lib/i18n/locales/pt/posts-calendar';

describe('NewPostButton', () => {
  it('is a link to the web composer with the New post label', () => {
    render(<NewPostButton testId="new-post-button" />);
    const link = screen.getByRole('link', { name: 'posts.newPostAction' });
    expect(link).toHaveAttribute('href', NEW_POST_HREF);
    expect(screen.getByTestId('new-post-button')).toBe(link);
  });


  it('says the calendar lists web and agent posts, and keeps the locales in sync', () => {
    expect(postsCalendarStringsPt.posts.subtitle).toBe(
      'Calendário das publicações feitas pela web e pelo seu agente no MCP.',
    );
    expect(postsCalendarStringsEn.posts.subtitle).toBe(
      'Calendar of the posts made on the web and by your agent through the MCP.',
    );
    expect(Object.keys(postsCalendarStringsPt.posts).sort()).toEqual(
      Object.keys(postsCalendarStringsEn.posts).sort(),
    );
    for (const key of Object.keys(postsCalendarStringsPt.posts)) {
      expect(key).not.toMatch(/^mcpOnboard/);
    }
  });
});
