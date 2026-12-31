import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/lib/i18n/provider';
import { useSessionQuery } from '@/lib/api';
vi.mock('@/components/beta-usage', () => ({ BetaUsage: () => <section data-testid="beta-usage-card" /> }));

import { AccountMenu } from '../account-menu';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/posts' }));
vi.mock('@/lib/api', () => ({ useSessionQuery: vi.fn() }));

function signIn(metadata: Record<string, string> | null): void {
  vi.mocked(useSessionQuery).mockReturnValue({ data: metadata === null ? null : { id: 'u1', user_metadata: metadata } } as never);
}

const show = (selfHosted = false): void => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <I18nProvider><AccountMenu selfHosted={selfHosted} /></I18nProvider>
    </QueryClientProvider>,
  );
};

describe('AccountMenu', () => {
  beforeEach(() => signIn({ name: 'Maria' }));

  it('keeps settings, sign out and help behind one button', () => {
    show();
    const trigger = screen.getByTestId('account-menu-trigger');
    expect(screen.queryByTestId('account-menu')).not.toBeInTheDocument();
    fireEvent.click(trigger);
    const menu = within(screen.getByTestId('account-menu'));
    expect(menu.getByText('Maria')).toBeInTheDocument();
    expect(menu.getByTestId('beta-usage-card')).toBeInTheDocument();
    expect(menu.getByTestId('profile-user-link')).toHaveAttribute('href', '/account');
    expect(menu.getByRole('button', { name: 'PT' })).toBeInTheDocument();
    expect(menu.getByTitle('Sair')).toBeInTheDocument();
    expect(menu.getByTestId('community-links')).toBeInTheDocument();
  });

  it('closes when the person goes to the profile', () => {
    show();
    fireEvent.click(screen.getByTestId('account-menu-trigger'));
    fireEvent.click(screen.getByTestId('profile-user-link'));
    expect(screen.queryByTestId('profile-user-link')).not.toBeInTheDocument();
  });

  it('names an account without a display name', () => {
    signIn({});
    show();
    fireEvent.click(screen.getByTestId('account-menu-trigger'));
    expect(screen.getByTestId('account-menu')).toHaveTextContent('Sua conta');
  });

  it('leaves the beta usage out when self-hosted', () => {
    show(true);
    fireEvent.click(screen.getByTestId('account-menu-trigger'));
    expect(screen.queryByTestId('beta-usage-card')).not.toBeInTheDocument();
  });

  it('renders nothing without a session', () => {
    signIn(null);
    show();
    expect(screen.queryByTestId('account-menu-trigger')).not.toBeInTheDocument();
  });
});
