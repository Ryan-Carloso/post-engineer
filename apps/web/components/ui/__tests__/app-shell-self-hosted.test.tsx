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

vi.mock('@/lib/pipeline-client', () => ({
  usePipelinePostsQuery: () => ({ data: { posts: [] } }),
}));

vi.mock('@/components/ui/account-panel', () => ({
  AccountPanel: () => <div data-testid="account-panel" />,
  MobileProfileLink: () => <div />,
}));

vi.mock('@/components/ui/version-badge', () => ({
  default: () => <span data-testid="version-badge">BETA</span>,
}));

vi.mock('@/components/access-notice', () => ({
  AccessNotice: () => <section data-testid="access-inactive-card" />,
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
  it('shows the beta usage card and the access banner for the hosted product', () => {
    render(shell(false));
    expect(screen.getAllByTestId('beta-usage-card').length).toBeGreaterThan(0);
    expect(screen.getByTestId('access-inactive-card')).toBeInTheDocument();
  });

  it('hides the beta usage card and the access banner when self-hosted', () => {
    render(shell(true));
    expect(screen.queryByTestId('beta-usage-card')).not.toBeInTheDocument();
    expect(screen.queryByTestId('access-inactive-card')).not.toBeInTheDocument();
    expect(screen.getByText('dashboard')).toBeInTheDocument();
  });
});
