import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('@/lib/i18n/provider', async () => {
  const { dictionaries } = await import('@/lib/i18n');
  return {
    useI18n: () => ({
      locale: 'en' as const,
      setLocale: vi.fn(),
      t: (key: string) => {
        const [section, name] = key.split('.');
        const table = dictionaries.en[section as keyof typeof dictionaries.en] as Record<string, string>;
        return table[name] ?? key;
      },
    }),
  };
});
vi.mock('@/lib/session-expiry', () => ({ notifyIfSessionExpired: vi.fn() }));

import PromptPersonasSection from '../components/prompt-personas-section';

const ANA = '11111111-1111-4111-8111-111111111111';
const BETO = '22222222-2222-4222-8222-222222222222';
const SLUG = 'my-prompt';

interface Persona {
  id: string;
  name: string;
  linked: boolean;
}

let personas: Persona[];
let requests: Array<{ method: string; path: string; body: unknown }>;
let failure: boolean;

beforeEach(() => {
  personas = [];
  requests = [];
  failure = false;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? 'GET';
      const body = typeof init.body === 'string' ? (JSON.parse(init.body) as { personaIds: string[] }) : undefined;
      requests.push({ method, path: String(url), body });
      if (failure) return Response.json({ success: false, code: 'VALIDATION_FAILED' }, { status: 400 });
      if (method === 'PUT' && body !== undefined) {
        personas = personas.map((persona) => ({ ...persona, linked: body.personaIds.includes(persona.id) }));
      }
      return Response.json({ success: true, personas });
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderSection(): void {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <PromptPersonasSection slug={SLUG} />
    </QueryClientProvider>,
  );
}

describe('prompt personas section', () => {
  it('invites the owner to create a persona when none exists', async () => {
    renderSection();
    expect(await screen.findByText('No persona uses this prompt yet.')).toBeInTheDocument();
    const create = screen.getByRole('link', { name: 'Create a persona' });
    expect(create).toHaveAttribute('href', '/persona');
    expect(requests).toEqual([{ method: 'GET', path: `/api/prompts/${SLUG}/personas`, body: undefined }]);
  });

  it('links an unlinked persona with the whole set, keeping the linked ones', async () => {
    personas = [
      { id: ANA, name: 'Ana', linked: true },
      { id: BETO, name: 'Beto', linked: false },
    ];
    renderSection();
    const beto = await screen.findByTestId(`prompt-persona-${BETO}`);
    expect(beto).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(beto);

    await waitFor(() => expect(screen.getByTestId(`prompt-persona-${BETO}`)).toHaveAttribute('aria-pressed', 'true'));
    expect(requests.filter((request) => request.method === 'PUT')).toEqual([
      { method: 'PUT', path: `/api/prompts/${SLUG}/personas`, body: { personaIds: [ANA, BETO] } },
    ]);
  });

  it('unlinks a linked persona', async () => {
    personas = [
      { id: ANA, name: 'Ana', linked: true },
      { id: BETO, name: 'Beto', linked: true },
    ];
    renderSection();
    fireEvent.click(await screen.findByTestId(`prompt-persona-${ANA}`));

    await waitFor(() => expect(screen.getByTestId(`prompt-persona-${ANA}`)).toHaveAttribute('aria-pressed', 'false'));
    expect(requests.filter((request) => request.method === 'PUT')).toEqual([
      { method: 'PUT', path: `/api/prompts/${SLUG}/personas`, body: { personaIds: [BETO] } },
    ]);
  });

  it('shows a localized error, not the raw failure, when the write is refused', async () => {
    personas = [{ id: ANA, name: 'Ana', linked: false }];
    renderSection();
    const ana = await screen.findByTestId(`prompt-persona-${ANA}`);
    failure = true;
    fireEvent.click(ana);
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save the personas. Try again.');
    expect(screen.queryByText(/VALIDATION_FAILED/)).not.toBeInTheDocument();
  });

  it('shows a localized error when the list cannot be loaded', async () => {
    failure = true;
    renderSection();
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load the personas. Try again.');
  });
});
