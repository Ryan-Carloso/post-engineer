import '@testing-library/jest-dom/vitest';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

const route = vi.hoisted(() => ({ pathname: '/posts' }));

vi.mock('next/navigation', () => ({ usePathname: () => route.pathname }));
vi.mock('@/lib/access-query', () => ({ useAccessQuery: () => ({ data: undefined }) }));
vi.mock('@/components/ui/account-menu', () => ({ AccountMenu: () => null }));
vi.mock('@/app/(main)/posts/notifications-panel', () => ({ NotificationsPanel: () => null }));

import { I18nProvider } from '@/lib/i18n/provider';
import { AppShell } from '../app-shell';

describe('AppShell width', () => {
  it.each([
    ['/posts', 'max-w-7xl'],
    ['/posts/new', 'max-w-5xl'],
    ['/personas', 'max-w-5xl'],
  ])('gives %s the width %s, bar and page alike', (pathname, width) => {
    route.pathname = pathname;
    render(<I18nProvider><AppShell><p>page</p></AppShell></I18nProvider>);
    expect(screen.getByText('page').parentElement).toHaveClass(width);
    expect(screen.getByTestId('top-bar').firstElementChild).toHaveClass(width);
  });
});
