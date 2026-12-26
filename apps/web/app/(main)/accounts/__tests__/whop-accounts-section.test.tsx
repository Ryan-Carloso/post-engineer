import '@testing-library/jest-dom/vitest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';

const push = vi.hoisted(() => vi.fn());

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
}));

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: React.ComponentProps<'a'> & { href: string }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));

vi.mock('@/lib/api', () => ({
  usePersonasQuery: vi.fn(),
}));

vi.mock('@/components/persona-avatar', () => ({
  default: ({ name }: { name: string }) => <span data-testid="persona-avatar">{name}</span>,
}));

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));

import { usePersonasQuery } from '@/lib/api';
import { OAuthConfiguredProvider } from '@/lib/oauth-configured-context';
import { WhopAccountsSection } from '../whop-accounts-section';

function personasQuery(overrides: Record<string, unknown> = {}): ReturnType<typeof usePersonasQuery> {
  return {
    data: [
      { id: 'persona-1', name: 'CheckTheFilings', createdAt: '2026-01-01', aiLabel: false },
      { id: 'persona 2', name: 'Projeto Europa', createdAt: '2026-01-01', aiLabel: false },
    ],
    isPending: false,
    isError: false,
    isFetching: false,
    refetch: vi.fn(),
    ...overrides,
  } as unknown as ReturnType<typeof usePersonasQuery>;
}

function show(whopConfigured = true): void {
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <OAuthConfiguredProvider configured={null} whopConfigured={whopConfigured}>
        {children}
      </OAuthConfiguredProvider>
    );
  }
  render(<WhopAccountsSection />, { wrapper: Wrapper });
}

beforeEach(() => {
  push.mockClear();
  vi.mocked(usePersonasQuery, { partial: true }).mockReturnValue(personasQuery());
});

describe('WhopAccountsSection', () => {
  it('renders the Whop tile in the available grid', () => {
    show();
    expect(screen.getByText('accounts.whopLabel')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'accounts.whopConnect' })).toBeEnabled();
    expect(screen.queryByTestId('provider-not-configured')).not.toBeInTheDocument();
  });

  it('disables the tile with a visible warning when Whop is not configured', () => {
    show(false);
    expect(screen.getByRole('button', { name: 'accounts.whopConnect' })).toBeDisabled();
    expect(screen.getByTestId('provider-not-configured')).toHaveTextContent('accounts.notConfigured');
    fireEvent.click(screen.getByRole('button', { name: 'accounts.whopConnect' }));
    expect(screen.queryByTestId('whop-persona-picker')).not.toBeInTheDocument();
  });

  it('opens a persona picker and navigates to the persona with Whop open', () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'accounts.whopConnect' }));
    const picker = screen.getByTestId('whop-persona-picker');
    expect(picker).toHaveTextContent('accounts.whopPickerTitle');
    fireEvent.click(screen.getByRole('button', { name: /Projeto Europa/ }));
    expect(push).toHaveBeenCalledWith('/personas/persona%202?section=whop');
  });

  it('shows a create-persona path when there are no personas', () => {
    vi.mocked(usePersonasQuery, { partial: true }).mockReturnValue(personasQuery({ data: [] }));
    show();
    fireEvent.click(screen.getByRole('button', { name: 'accounts.whopConnect' }));
    expect(screen.getByText('accounts.whopPickerEmpty')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'accounts.whopPickerCreate' })).toHaveAttribute('href', '/personas');
  });

  it('shows loading while personas load', () => {
    vi.mocked(usePersonasQuery, { partial: true }).mockReturnValue(
      personasQuery({ data: undefined, isPending: true, isFetching: true }),
    );
    show();
    fireEvent.click(screen.getByRole('button', { name: 'accounts.whopConnect' }));
    expect(screen.getByRole('status')).toHaveTextContent('accounts.whopPickerLoading');
  });

  it('shows an error with retry when personas fail to load', () => {
    const refetch = vi.fn();
    vi.mocked(usePersonasQuery, { partial: true }).mockReturnValue(
      personasQuery({ data: undefined, isError: true, refetch }),
    );
    show();
    fireEvent.click(screen.getByRole('button', { name: 'accounts.whopConnect' }));
    expect(screen.getByRole('alert')).toHaveTextContent('accounts.whopPickerError');
    fireEvent.click(screen.getByRole('button', { name: 'accounts.tryAgain' }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('closes the picker without navigating', () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'accounts.whopConnect' }));
    fireEvent.click(screen.getByRole('button', { name: 'accounts.closeDialog' }));
    expect(screen.queryByTestId('whop-persona-picker')).not.toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });
});
