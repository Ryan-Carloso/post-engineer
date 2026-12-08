import '@testing-library/jest-dom/vitest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { FormProvider, useForm } from 'react-hook-form';
import type { ReactNode } from 'react';

import { enDictionary } from '@/lib/i18n';
import { usePersonaStore } from '@/lib/store';
import { emptyPersonaDefaultAccounts } from '@/lib/persona-publishing-accounts';
import { GITHUB_STAR_PENDING_KEY } from '@/components/github-star-prompt';
import { PersonaSubmit } from '../persona-submit';

let queryClient = new QueryClient();

const api = vi.hoisted(() => ({
  createPersona: vi.fn(),
  updateMutateAsync: vi.fn(),
  push: vi.fn(),
}));

vi.mock('@/lib/api', () => ({
  createPersona: api.createPersona,
  useUpdatePersonaMutation: () => ({ mutateAsync: api.updateMutateAsync, isPending: false }),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/persona',
  useRouter: () => ({ push: api.push, back: vi.fn() }),
}));
vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    t: (key: string) => {
      const [section, name] = key.split('.');
      return (enDictionary as unknown as Record<string, Record<string, string>>)[section][name];
    },
    locale: 'en',
  }),
}));

function Wrapper({ children }: { children: ReactNode }) {
  const methods = useForm();
  return (
    <QueryClientProvider client={queryClient}>
      <FormProvider {...methods}>{children}</FormProvider>
    </QueryClientProvider>
  );
}

function fillRequiredFields(): void {
  const store = usePersonaStore.getState();
  store.setName('Maria');
  store.setPublishingAccounts({ ...emptyPersonaDefaultAccounts(), youtube: ['UC1'] });
}

beforeEach(() => {
  vi.clearAllMocks();
  queryClient = new QueryClient();
  window.localStorage.clear();
  window.sessionStorage.clear();
  usePersonaStore.getState().resetForm();
  fillRequiredFields();
  api.createPersona.mockResolvedValue({ success: true, personaId: '11111111-1111-4111-8111-111111111111' });
  api.updateMutateAsync.mockResolvedValue({ success: true });
});

async function submit(editId: string | null = null): Promise<void> {
  render(<PersonaSubmit editId={editId} />, { wrapper: Wrapper });
  fireEvent.click(screen.getByRole('button'));
  await waitFor(() => expect(usePersonaStore.getState().result).not.toBeNull());
}

describe('PersonaSubmit GitHub star prompt', () => {
  it('queues the star prompt after creating the first persona', async () => {
    queryClient.setQueryData(['persona-list'], []);
    await submit();
    expect(usePersonaStore.getState().result?.success).toBe(true);
    expect(window.sessionStorage.getItem(GITHUB_STAR_PENDING_KEY)).toBe('1');
    expect(api.push).toHaveBeenCalledTimes(1);
  });

  it('does not queue the star prompt when a persona already exists', async () => {
    queryClient.setQueryData(['persona-list'], [{ id: 'existing-persona' }]);
    await submit();
    expect(usePersonaStore.getState().result?.success).toBe(true);
    expect(window.sessionStorage.getItem(GITHUB_STAR_PENDING_KEY)).toBeNull();
  });

  it('does not queue the star prompt when the persona list is unknown', async () => {
    await submit();
    expect(usePersonaStore.getState().result?.success).toBe(true);
    expect(window.sessionStorage.getItem(GITHUB_STAR_PENDING_KEY)).toBeNull();
  });

  it('does not queue the star prompt when creating the first persona fails', async () => {
    queryClient.setQueryData(['persona-list'], []);
    api.createPersona.mockResolvedValue({ success: false, error: 'nope' });
    await submit();
    expect(usePersonaStore.getState().result?.success).toBe(false);
    expect(window.sessionStorage.getItem(GITHUB_STAR_PENDING_KEY)).toBeNull();
    expect(api.push).not.toHaveBeenCalled();
  });

  it('does not queue the star prompt when editing a persona', async () => {
    queryClient.setQueryData(['persona-list'], []);
    const store = usePersonaStore.getState();
    store.setPublishingAccountsLoaded(true);
    store.setLoadedPublishingAccounts(store.publishingAccounts);
    await submit('11111111-1111-4111-8111-111111111111');
    expect(usePersonaStore.getState().result?.success).toBe(true);
    expect(api.createPersona).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem(GITHUB_STAR_PENDING_KEY)).toBeNull();
  });
});
