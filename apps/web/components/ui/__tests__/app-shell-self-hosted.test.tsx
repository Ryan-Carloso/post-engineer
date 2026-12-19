import '@testing-library/jest-dom/vitest';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';

vi.mock('next/image', () => ({
  default: ({ alt, ...props }: React.ComponentProps<'img'>) => <img alt={alt} {...props} />,
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/posts',
}));

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({ t: (key: string) => key, locale: 'en', setLocale: () => undefined }),
}));

vi.mock('@/lib/pipeline-gate', () => ({
  GATE_LIST_LIMIT: 100,
  usePipelineGateQuery: () => ({ data: [] }),
}));

vi.mock('@/components/ui/account-panel', () => ({
  AccountPanel: () => <div data-testid="account-panel" />,
  MobileProfileLink: () => <div />,
}));

vi.mock('@/components/ui/version-badge', () => ({
  default: () => <span data-testid="version-badge">BETA</span>,
}));

vi.mock('@/components/beta-usage', () => ({
  BetaUsage: () => <section data-testid="beta-usage-card" />,
}));

import { AppShell } from '../app-shell';

function shell(selfHosted: boolean): ReactNode {
  return (
    <AppShell selfHosted={selfHosted}>
      <p>dashboard</p>
    </AppShell>
  );
}

describe('AppShell self-hosted access chrome', () => {
  it('shows the beta usage card for the hosted product', () => {
    render(shell(false));
    expect(screen.getAllByTestId('beta-usage-card').length).toBeGreaterThan(0);
  });

  it('hides the beta usage card when self-hosted', () => {
    render(shell(true));
    expect(screen.queryByTestId('beta-usage-card')).not.toBeInTheDocument();
    expect(screen.getByText('dashboard')).toBeInTheDocument();
  });
});

describe('AppShell sidebar scroll', () => {
  it('scrolls nav and footer together in one area with no visible scrollbar', () => {
    const { container } = render(shell(false));
    const aside = container.querySelector('aside');
    const scrollers = aside?.querySelectorAll('[class*="overflow-y-auto"]');
    expect(scrollers).toHaveLength(1);
    const scroller = scrollers?.[0];
    expect(scroller).toHaveClass('[scrollbar-width:none]', '[&::-webkit-scrollbar]:hidden');
    expect(scroller?.querySelector('nav')).not.toBeNull();
    expect(scroller?.querySelector('[data-sidebar-footer]')).not.toBeNull();
  });
});
