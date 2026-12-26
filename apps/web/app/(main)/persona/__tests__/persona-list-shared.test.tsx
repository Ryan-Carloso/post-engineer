import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { FormProvider, useForm } from 'react-hook-form';
import type { ReactNode } from 'react';

import { usePersonaListQuery, usePersonasQuery } from '@/lib/api';
import { I18nProvider } from '@/lib/i18n/provider';
import { emptyPersonaDefaultAccounts } from '@/lib/persona-publishing-accounts';
import { usePersonaStore } from '@/lib/store';
import { PersonaSubmit } from '../persona-submit';

const push = vi.hoisted(() => vi.fn());

vi.mock('next/navigation', () => ({
  usePathname: () => '/persona',
  useRouter: () => ({ push, back: vi.fn() }),
}));

let personas: { id: string; name: string }[] = [];
const fetchMock = vi.fn<typeof fetch>();

function listFetches(): number {
  return fetchMock.mock.calls.filter(([url]) => url === '/api/persona/list').length;
}

function Wrapper({ children }: { children: ReactNode }) {
  const methods = useForm();
  return <FormProvider {...methods}>{children}</FormProvider>;
}

function clientWrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return function ClientWrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>
        <I18nProvider>
          <Wrapper>{children}</Wrapper>
        </I18nProvider>
      </QueryClientProvider>
    );
  };
}

function PersonaNames() {
  const { data } = usePersonasQuery();
  return <p data-testid="names">{data?.map((persona) => persona.name).join(',')}</p>;
}

beforeEach(() => {
  personas = [{ id: 'p1', name: 'Ana' }];
  push.mockReset();
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url, init) => {
    if (url === '/api/persona' && init?.method === 'POST') {
      personas = [...personas, { id: 'p2', name: 'Maria' }];
      return Response.json({ success: true, personaId: 'p2' });
    }
    return Response.json({ authenticated: true, personas });
  });
  vi.stubGlobal('fetch', fetchMock);
  usePersonaStore.getState().resetForm();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('shared persona list cache', () => {
  it('fetches the list once when both hooks are mounted', async () => {
    const { result } = renderHook(() => ({ personas: usePersonasQuery(), list: usePersonaListQuery() }), {
      wrapper: clientWrapper(),
    });
    await waitFor(() => expect(result.current.personas.data).toEqual(personas));
    await waitFor(() => expect(result.current.list.data).toEqual(personas));
    expect(listFetches()).toBe(1);
  });

  it('refreshes a usePersonasQuery consumer after a persona is created', async () => {
    const store = usePersonaStore.getState();
    store.setName('Maria');
    store.setPublishingAccounts({ ...emptyPersonaDefaultAccounts(), youtube: ['UC1'] });
    render(
      <>
        <PersonaNames />
        <PersonaSubmit editId={null} />
      </>,
      { wrapper: clientWrapper() },
    );
    await waitFor(() => expect(screen.getByTestId('names')).toHaveTextContent('Ana'));

    fireEvent.click(screen.getByRole('button'));
    await waitFor(() => expect(push).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByTestId('names')).toHaveTextContent('Ana,Maria'));
    expect(listFetches()).toBe(2);
  });
});
