import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

vi.mock('next/image', () => ({
  default: ({ alt, ...props }: React.ComponentProps<'img'>) => <img alt={alt} {...props} />,
}));

vi.mock('@/lib/supabase/client', () => ({
  createSupabaseClient: () => ({ auth: { getSession: vi.fn() } }),
}));

vi.mock('@/lib/ui', () => ({
  INPUT_CLASS: '',
  ProfileIcon: () => <span data-testid="icon-sparkles" />,
  PlusIcon: () => <span data-testid="icon-plus" />,
  SpinnerIcon: () => <span data-testid="icon-spinner" />,
  TrashIcon: () => <span data-testid="icon-trash" />,
}));

vi.mock('@/lib/i18n/provider', () => {
  const t = (key: string) => key;
  function I18nProvider({ children }: { children: ReactNode }) {
    return <>{children}</>;
  }
  I18nProvider.displayName = 'I18nProvider';
  return {
    useI18n: () => ({ t, locale: 'pt', setLocale: vi.fn() }),
    I18nProvider,
  };
});

vi.mock('../../accounts/accounts-section', () => ({ AccountsSection: () => null }));
vi.mock('../persona-networks', () => ({ PersonaNetworks: () => null }));
vi.mock('@/lib/social-accounts-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/social-accounts-queries')>()),
  useSocialAccountsQuery: () => ({ data: { authenticated: true, accounts: [] }, error: null, isError: false }),
}));

import PersonasPage from '../page';
import { shouldRetryQuery } from '@/lib/query-retry';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('app/(main)/personas/page — list request failure', () => {
  it('shows the error state once and does not refetch in a loop', async () => {
    const fetchMock = vi.fn(
      async (): Promise<{
        ok: boolean;
        status: number;
        json: () => Promise<unknown>;
      }> => ({
        ok: false,
        status: 400,
        json: async () => ({ success: false }),
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const client = new QueryClient({
      defaultOptions: { queries: { retry: shouldRetryQuery, retryDelay: 0 } },
    });
    render(
      <QueryClientProvider client={client}>
        <PersonasPage />
      </QueryClientProvider>,
    );

    expect(
      await screen.findByRole('heading', { name: 'personas.loadError' }),
    ).toBeVisible();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('heading', { name: 'personas.loadError' })).toBeVisible();

    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ authenticated: true, personas: [] }),
    });
    fireEvent.click(screen.getByRole('button', { name: 'personas.tryAgain' }));
    expect(await screen.findByText('personas.emptyTitle')).toBeVisible();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
