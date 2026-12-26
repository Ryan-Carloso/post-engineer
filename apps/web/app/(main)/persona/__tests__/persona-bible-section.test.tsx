import '@testing-library/jest-dom/vitest';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { enDictionary } from '@/lib/i18n';
import { PersonaBibleSection } from '../persona-sections';

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    t: (key: string, vars?: Record<string, string>) => {
      const [section, name] = key.split('.');
      const template = (enDictionary as unknown as Record<string, Record<string, string>>)[section][name];
      return template.replace(/\{(\w+)\}/g, (_match, variable: string) => vars?.[variable] ?? '');
    },
    locale: 'en',
  }),
}));

const PERSONA_ID = '11111111-1111-4111-8111-111111111111';
const STORED = {
  version: 1,
  summary: 'Ana explains money without jargon.',
  tone: 'Warm and direct.',
  catchphrases: ['idle money is sad money', 'pay yourself first'],
};

interface Call {
  method: string;
  url: string;
  body: unknown;
}

let calls: Call[] = [];

function stubFetch(handlers: { get?: () => Response; put?: (body: unknown) => Response }): void {
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
      calls.push({ method, url, body });
      if (url.startsWith('/api/persona/bible/versions')) return Response.json({ success: true, versions: [], nextBefore: null });
      if (method === 'PUT') return handlers.put?.(body) ?? Response.json({ success: true, bible: null, bibleUpdatedAt: null, version: null });
      return handlers.get?.() ?? Response.json({ success: true, bible: null, bibleUpdatedAt: null });
    }),
  );
}

function renderSection(personaId: string | null): void {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  render(<PersonaBibleSection personaId={personaId} />, { wrapper });
}

function markdown(): HTMLTextAreaElement {
  return screen.getByTestId('persona-bible-markdown') as HTMLTextAreaElement;
}

const STORED_MARKDOWN =
  '# Personality\n\n## Summary\n\nAna explains money without jargon.\n\n## Tone\n\nWarm and direct.\n\n## Catchphrases\n\n- idle money is sad money\n- pay yourself first\n';

beforeEach(() => {
  stubFetch({});
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('PersonaBibleSection', () => {
  it('asks to save a new persona first and never fetches', () => {
    renderSection(null);
    expect(screen.getByTestId('persona-bible-save-first')).toHaveTextContent(enDictionary.personaBible.saveFirst);
    expect(screen.queryByTestId('persona-bible-save')).not.toBeInTheDocument();
    expect(calls).toEqual([]);
  });

  it('loads the stored bible as rendered markdown', async () => {
    stubFetch({ get: () => Response.json({ success: true, bible: STORED, bibleUpdatedAt: '2026-12-01T10:00:00.000Z' }) });
    renderSection(PERSONA_ID);
    expect(screen.getByText(enDictionary.personaBible.loading)).toBeInTheDocument();
    await waitFor(() => expect(markdown()).toHaveValue(STORED_MARKDOWN));
    expect(markdown()).not.toHaveAttribute('maxLength');
    expect(screen.getByText(/^Last saved /)).toBeInTheDocument();
    expect(calls[0]).toEqual({ method: 'GET', url: `/api/persona/bible?personaId=${PERSONA_ID}`, body: undefined });
  });

  it('saves the edited markdown and shows the saved state', async () => {
    stubFetch({
      get: () => Response.json({ success: true, bible: STORED, bibleUpdatedAt: null }),
      put: (body) => Response.json({ success: true, bible: (body as { bible: unknown }).bible, bibleUpdatedAt: '2026-12-02T10:00:00.000Z', version: 2 }),
    });
    renderSection(PERSONA_ID);
    await waitFor(() => expect(markdown()).toHaveValue(STORED_MARKDOWN));

    fireEvent.change(markdown(), {
      target: {
        value:
          '# Personality\n\n## Summary\n\nAna explains money without jargon.\n\n## Catchphrases\n\n- idle money is sad money\n- pay yourself first\n\n## Avoid\n\n- crypto tips\n- promises of returns\n',
      },
    });
    fireEvent.click(screen.getByTestId('persona-bible-save'));

    await waitFor(() => expect(screen.getByTestId('persona-bible-saved')).toHaveTextContent(enDictionary.personaBible.saved));
    expect(calls.find((call) => call.method === 'PUT')).toEqual({
      method: 'PUT',
      url: '/api/persona/bible',
      body: {
        personaId: PERSONA_ID,
        bible: {
          version: 1,
          summary: STORED.summary,
          catchphrases: STORED.catchphrases,
          avoid: ['crypto tips', 'promises of returns'],
        },
      },
    });
    expect(markdown()).toHaveValue(
      '# Personality\n\n## Summary\n\nAna explains money without jargon.\n\n## Catchphrases\n\n- idle money is sad money\n- pay yourself first\n\n## Avoid\n\n- crypto tips\n- promises of returns\n',
    );
  });

  it('sends null when every field is empty', async () => {
    stubFetch({ get: () => Response.json({ success: true, bible: { version: 1, tone: 'x' }, bibleUpdatedAt: null }) });
    renderSection(PERSONA_ID);
    await waitFor(() => expect(markdown()).toHaveValue('# Personality\n\n## Tone\n\nx\n'));
    fireEvent.change(markdown(), { target: { value: '   ' } });
    fireEvent.click(screen.getByTestId('persona-bible-save'));
    await waitFor(() => expect(calls.some((call) => call.method === 'PUT')).toBe(true));
    expect(calls.find((call) => call.method === 'PUT')?.body).toEqual({ personaId: PERSONA_ID, bible: null });
  });

  it('blocks an invalid bible before it sends anything', async () => {
    renderSection(PERSONA_ID);
    await waitFor(() => expect(markdown()).toBeEnabled());
    fireEvent.change(markdown(), { target: { value: `## Avoid\n\n- ${'x'.repeat(201)}\n` } });
    fireEvent.click(screen.getByTestId('persona-bible-save'));
    expect(await screen.findByText(/^The personality is not valid: personality\.avoid\.0:/)).toBeInTheDocument();
    expect(calls.filter((call) => call.method === 'PUT')).toEqual([]);
  });

  it('rejects markdown over the UTF-8 byte cap on save, with no character cap on the textarea', async () => {
    renderSection(PERSONA_ID);
    await waitFor(() => expect(markdown()).toBeEnabled());
    expect(markdown().maxLength).toBe(-1);
    fireEvent.change(markdown(), { target: { value: `## Summary\n\n${'é'.repeat(40000)}\n` } });
    fireEvent.click(screen.getByTestId('persona-bible-save'));
    expect(await screen.findByText(/markdown: at most 16384 bytes/)).toBeInTheDocument();
    expect(calls.filter((call) => call.method === 'PUT')).toEqual([]);
  });

  it('shows the server reason for a 400 and a generic error otherwise', async () => {
    let status = 400;
    stubFetch({
      put: () => Response.json({ success: false, error: 'bible.tone: too long' }, { status }),
    });
    renderSection(PERSONA_ID);
    await waitFor(() => expect(markdown()).toBeEnabled());
    fireEvent.change(markdown(), { target: { value: '## Tone\n\ncalm\n' } });
    fireEvent.click(screen.getByTestId('persona-bible-save'));
    expect(await screen.findByText('The personality is not valid: bible.tone: too long')).toBeInTheDocument();

    status = 500;
    fireEvent.click(screen.getByTestId('persona-bible-save'));
    expect(await screen.findByText(enDictionary.personaBible.errSave)).toBeInTheDocument();
    fireEvent.change(markdown(), { target: { value: '## Tone\n\ncalmer\n' } });
    expect(screen.queryByText(enDictionary.personaBible.errSave)).not.toBeInTheDocument();
  });

  it('keeps the user edits when a save fails and the snapshot is restored', async () => {
    stubFetch({
      get: () => Response.json({ success: true, bible: STORED, bibleUpdatedAt: null }),
      put: () => Response.json({ success: false, error: 'db down' }, { status: 500 }),
    });
    renderSection(PERSONA_ID);
    await waitFor(() => expect(markdown()).toHaveValue(STORED_MARKDOWN));
    const edited = '## Tone\n\nedited but not saved\n';
    fireEvent.change(markdown(), { target: { value: edited } });
    fireEvent.click(screen.getByTestId('persona-bible-save'));
    expect(await screen.findByText(enDictionary.personaBible.errSave)).toBeInTheDocument();
    expect(markdown()).toHaveValue(edited);
  });

  it('offers a retry when the bible cannot be loaded', async () => {
    let fail = true;
    stubFetch({
      get: () => (fail ? Response.json({ success: false }, { status: 500 }) : Response.json({ success: true, bible: STORED, bibleUpdatedAt: null })),
    });
    renderSection(PERSONA_ID);
    expect(await screen.findByText(enDictionary.personaBible.loadError)).toBeInTheDocument();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: enDictionary.persona.tryAgain }));
    await waitFor(() => expect(markdown()).toHaveValue(STORED_MARKDOWN));
  });
});
