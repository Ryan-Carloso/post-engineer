import '@testing-library/jest-dom/vitest';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const state = vi.hoisted(() => ({
  signedIn: true as boolean,
  query: { isPending: false, isError: false, data: undefined as unknown, refetch: vi.fn() },
}));

const usePersonasQueryMock = vi.hoisted(() => vi.fn());

vi.mock('@/components/session-gate', () => ({
  useSignedIn: () => state.signedIn,
}));

vi.mock('@/lib/api', () => ({
  usePersonasQuery: usePersonasQueryMock,
}));

vi.mock('@/lib/i18n/provider', async () => {
  const { dictionaries } = await import('@/lib/i18n');
  return {
    useI18n: () => ({
      locale: 'en' as const,
      setLocale: vi.fn(),
      t: (key: string, vars?: Record<string, string | number>) => {
        const [section, name] = key.split('.');
        const table = dictionaries.en[section as keyof typeof dictionaries.en] as Record<string, string>;
        const text = table[name] ?? key;
        return vars === undefined ? text : text.replace(/\{\w+\}/g, (match) => String(vars[match.slice(1, -1)]));
      },
    }),
  };
});

import RoleSetupRecipes from '../components/role-setup-recipes';

const PERSONA_ID = '11111111-1111-4111-8111-111111111111';

function renderRecipes() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return render(<RoleSetupRecipes />, { wrapper });
}

describe('RoleSetupRecipes', () => {
  beforeEach(() => {
    usePersonasQueryMock.mockClear();
    usePersonasQueryMock.mockImplementation(() => state.query);
    state.signedIn = true;
    state.query = {
      isPending: false,
      isError: false,
      data: [{ id: PERSONA_ID, name: 'Luna', createdAt: '2026-01-01T00:00:00Z', aiLabel: true }],
      refetch: vi.fn(),
    };
    Object.defineProperty(window.navigator, 'clipboard', {
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
      configurable: true,
    });
  });

  it('signed out shows the sign-in CTA and never calls the personas query or generator', async () => {
    state.signedIn = false;
    renderRecipes();
    expect(await screen.findByTestId('recipes-sign-in-cta')).toBeInTheDocument();
    expect(screen.queryByTestId('role-setup-recipe')).toBeNull();
    expect(usePersonasQueryMock).not.toHaveBeenCalled();
  });

  it('loading shows a skeleton', () => {
    state.query = { isPending: true, isError: false, data: undefined, refetch: vi.fn() };
    renderRecipes();
    expect(screen.getByTestId('role-recipe-loading')).toBeInTheDocument();
  });

  it('error shows a retry that refetches', async () => {
    const refetch = vi.fn().mockResolvedValue(undefined);
    state.query = { isPending: false, isError: true, data: undefined, refetch };
    renderRecipes();
    fireEvent.click(await screen.findByTestId('role-recipe-retry'));
    await waitFor(() => expect(refetch).toHaveBeenCalled());
  });

  it('zero personas disables the role select and links to create', async () => {
    state.query = { isPending: false, isError: false, data: [], refetch: vi.fn() };
    renderRecipes();
    expect(await screen.findByTestId('role-recipe-role')).toBeDisabled();
    expect(screen.getByTestId('role-recipe-create-persona')).toHaveAttribute('href', '/personas');
    expect(screen.queryByTestId('role-setup-recipe')).toBeNull();
  });

  it('loaded shows the standalone recipe and copies it', async () => {
    renderRecipes();
    const recipe = await screen.findByTestId('role-setup-recipe');
    expect(recipe).toHaveTextContent('persona_bible (action: get)');
    expect(recipe).toHaveTextContent(PERSONA_ID);
    expect(recipe).toHaveTextContent('kind script');
    expect(screen.getByTestId('role-recipe-role')).not.toBeDisabled();
    fireEvent.click(screen.getByTestId('role-recipe-copy'));
    await waitFor(() => expect(window.navigator.clipboard.writeText).toHaveBeenCalled());
    const written = String((window.navigator.clipboard.writeText as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]);
    expect(written).toContain('persona_bible (action: get)');
    const user = userEvent.setup();
    await user.click(screen.getByTestId('role-recipe-role'));
    await user.click(await screen.findByRole('option', { name: 'Publisher' }));
    await waitFor(() => expect(screen.getByTestId('role-setup-recipe')).toHaveTextContent('publish_video'));
  });
});
