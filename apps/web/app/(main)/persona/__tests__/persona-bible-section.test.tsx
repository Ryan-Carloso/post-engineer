import '@testing-library/jest-dom/vitest';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { enDictionary } from '@/lib/i18n';
import { PersonaPersonalitySection } from '../persona-sections';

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
const STORED_MARKDOWN =
  '# Personality\n\n## Summary\n\nAna explains money without jargon.\n\n## Tone\n\nWarm and direct.\n\n## Catchphrases\n\n- idle money is sad money\n- pay yourself first\n';

interface Call {
  method: string;
  url: string;
  body: unknown;
}

let calls: Call[] = [];

function stubFetch(handlers: { get?: () => Response; put?: (body: unknown) => Response; versions?: () => Response }): void {
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
      calls.push({ method, url, body });
      if (url.startsWith('/api/persona/personality/versions')) return handlers.versions?.() ?? Response.json({ success: true, versions: [], nextBefore: null });
      if (url.startsWith('/api/persona/personality/proposals')) return Response.json({ success: true, proposals: [] });
      if (url.startsWith('/api/experiments/tests')) return Response.json({ success: true, tests: [] });
      if (method === 'PUT') return handlers.put?.(body) ?? Response.json({ success: true, personalityMarkdown: STORED_MARKDOWN, personalityUpdatedAt: null, version: 1 });
      return handlers.get?.() ?? Response.json({ success: true, personalityMarkdown: STORED_MARKDOWN, personalityUpdatedAt: null, version: 1 });
    }),
  );
}

function renderSection(personaId: string | null, mutationRetry = false): void {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: mutationRetry ? 1 : false, retryDelay: 0 } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  render(<PersonaPersonalitySection personaId={personaId} />, { wrapper });
}

function markdown(): HTMLTextAreaElement {
  return screen.getByTestId('persona-personality-markdown') as HTMLTextAreaElement;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('PersonaPersonalitySection', () => {
  it('asks to save a new persona first and never fetches', () => {
    stubFetch({});
    renderSection(null);
    expect(screen.getByTestId('persona-personality-save-first')).toHaveTextContent(enDictionary.personaPersonality.saveFirst);
    expect(screen.queryByTestId('persona-personality-save')).not.toBeInTheDocument();
    expect(calls).toEqual([]);
  });

  it('loads the stored markdown', async () => {
    stubFetch({ get: () => Response.json({ success: true, personalityMarkdown: STORED_MARKDOWN, personalityUpdatedAt: '2026-12-01T10:00:00.000Z', version: 2 }) });
    renderSection(PERSONA_ID);
    expect(screen.getByText(enDictionary.personaPersonality.loading)).toBeInTheDocument();
    await waitFor(() => expect(markdown()).toHaveValue(STORED_MARKDOWN));
    expect(calls[0]).toEqual({ method: 'GET', url: `/api/persona/personality?personaId=${PERSONA_ID}`, body: undefined });
  });

  it('saves markdown with the stored version as expectedVersion and a writeId', async () => {
    const next = '# Personality\n\n## Summary\n\nAna explains money without jargon.\n\n## Avoid\n\n- crypto tips\n';
    stubFetch({
      get: () => Response.json({ success: true, personalityMarkdown: STORED_MARKDOWN, personalityUpdatedAt: null, version: 1 }),
      put: () => Response.json({ success: true, personalityMarkdown: next, personalityUpdatedAt: '2026-12-02T10:00:00.000Z', version: 2 }),
    });
    renderSection(PERSONA_ID);
    await waitFor(() => expect(markdown()).toHaveValue(STORED_MARKDOWN));
    fireEvent.change(markdown(), { target: { value: next } });
    fireEvent.click(screen.getByTestId('persona-personality-save'));
    await waitFor(() => expect(screen.getByTestId('persona-personality-saved')).toHaveTextContent(enDictionary.personaPersonality.saved));
    expect(calls.find((call) => call.method === 'PUT')).toEqual({
      method: 'PUT',
      url: '/api/persona/personality',
      body: { personaId: PERSONA_ID, markdown: next, expectedVersion: 1, writeId: expect.any(String) },
    });
  });

  it('sends a null expectedVersion when no version is stored yet', async () => {
    const next = '# Personality\n\n## Tone\n\nWarm\n';
    stubFetch({
      get: () => Response.json({ success: true, personalityMarkdown: '# Personality\n', personalityUpdatedAt: null, version: null }),
      put: () => Response.json({ success: true, personalityMarkdown: next, personalityUpdatedAt: null, version: 1 }),
    });
    renderSection(PERSONA_ID);
    await waitFor(() => expect(markdown()).toHaveValue('# Personality\n'));
    fireEvent.change(markdown(), { target: { value: next } });
    fireEvent.click(screen.getByTestId('persona-personality-save'));
    await waitFor(() => expect(screen.getByTestId('persona-personality-saved')).toBeInTheDocument());
    expect(calls.find((call) => call.method === 'PUT')?.body).toEqual({
      personaId: PERSONA_ID,
      markdown: next,
      expectedVersion: null,
      writeId: expect.any(String),
    });
  });

  it('reuses the writeId on an unchanged second click after failure and mints a new one for a changed draft', async () => {
    const draft = '# Personality\n\n## Tone\n\nMine, unsaved\n';
    stubFetch({
      get: () => Response.json({ success: true, personalityMarkdown: STORED_MARKDOWN, personalityUpdatedAt: null, version: 1 }),
      put: () => Response.json({ success: false, error: 'down', code: null }, { status: 500 }),
    });
    renderSection(PERSONA_ID);
    await waitFor(() => expect(markdown()).toHaveValue(STORED_MARKDOWN));
    fireEvent.change(markdown(), { target: { value: draft } });
    fireEvent.click(screen.getByTestId('persona-personality-save'));
    expect(await screen.findByText(enDictionary.personaPersonality.errSave)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('persona-personality-save')).toBeEnabled());
    fireEvent.click(screen.getByTestId('persona-personality-save'));
    await waitFor(() => expect(calls.filter((call) => call.method === 'PUT')).toHaveLength(2));
    await waitFor(() => expect(screen.getByTestId('persona-personality-save')).toBeEnabled());
    fireEvent.change(markdown(), { target: { value: '# Personality\n\n## Tone\n\nMine, edited\n' } });
    fireEvent.click(screen.getByTestId('persona-personality-save'));
    await waitFor(() => expect(calls.filter((call) => call.method === 'PUT')).toHaveLength(3));
    const bodies = calls.filter((call) => call.method === 'PUT').map((call) => call.body as { writeId: string; expectedVersion: number });
    expect(bodies.map((body) => body.expectedVersion)).toEqual([1, 1, 1]);
    expect(bodies[1]?.writeId).toBe(bodies[0]?.writeId);
    expect(bodies[2]?.writeId).not.toBe(bodies[0]?.writeId);
  });

  it('reuses the same writeId across a react-query retry of one save', async () => {
    const next = '# Personality\n\n## Tone\n\nRetried\n';
    let puts = 0;
    stubFetch({
      get: () => Response.json({ success: true, personalityMarkdown: STORED_MARKDOWN, personalityUpdatedAt: null, version: 1 }),
      put: () => {
        puts += 1;
        return puts === 1
          ? Response.json({ success: false, error: 'down', code: null }, { status: 500 })
          : Response.json({ success: true, personalityMarkdown: next, personalityUpdatedAt: null, version: 2 });
      },
    });
    renderSection(PERSONA_ID, true);
    await waitFor(() => expect(markdown()).toHaveValue(STORED_MARKDOWN));
    fireEvent.change(markdown(), { target: { value: next } });
    fireEvent.click(screen.getByTestId('persona-personality-save'));
    await waitFor(() => expect(screen.getByTestId('persona-personality-saved')).toBeInTheDocument());
    const bodies = calls.filter((call) => call.method === 'PUT').map((call) => call.body as { writeId: string });
    expect(bodies).toHaveLength(2);
    expect(bodies[1]?.writeId).toBe(bodies[0]?.writeId);
  });

  it('blocks invalid markdown before sending anything', async () => {
    stubFetch({});
    renderSection(PERSONA_ID);
    await waitFor(() => expect(markdown()).toBeEnabled());
    fireEvent.change(markdown(), { target: { value: '## Vibes\n\nx\n' } });
    fireEvent.click(screen.getByTestId('persona-personality-save'));
    expect(await screen.findByText(/markdown: unknown section "Vibes"/)).toBeInTheDocument();
    expect(calls.filter((call) => call.method === 'PUT')).toEqual([]);
  });

  it('keeps the draft after a 409 and saves it again against the reloaded version', async () => {
    const draft = '# Personality\n\n## Tone\n\nMine\n';
    let reads = 0;
    let puts = 0;
    stubFetch({
      get: () => {
        reads += 1;
        return Response.json({
          success: true,
          personalityMarkdown: reads === 1 ? STORED_MARKDOWN : '# Personality\n\n## Tone\n\nNewer\n',
          personalityUpdatedAt: `2026-12-0${reads}T10:00:00.000Z`,
          version: reads === 1 ? 1 : 2,
        });
      },
      put: () => {
        puts += 1;
        return puts === 1
          ? Response.json({ success: false, error: 'conflict', code: 'PERSONALITY_VERSION_CONFLICT', currentVersion: 2 }, { status: 409 })
          : Response.json({ success: true, personalityMarkdown: draft, personalityUpdatedAt: '2026-12-03T10:00:00.000Z', version: 3 });
      },
    });
    renderSection(PERSONA_ID);
    await waitFor(() => expect(markdown()).toHaveValue(STORED_MARKDOWN));
    fireEvent.change(markdown(), { target: { value: draft } });
    fireEvent.click(screen.getByTestId('persona-personality-save'));
    expect(await screen.findByText(enDictionary.personaPersonality.errConflict)).toBeInTheDocument();
    await waitFor(() => expect(reads).toBeGreaterThan(1));
    await waitFor(() => expect(screen.getByTestId('persona-personality-save')).toBeEnabled());
    expect(markdown()).toHaveValue(draft);
    fireEvent.click(screen.getByTestId('persona-personality-save'));
    await waitFor(() => expect(screen.getByTestId('persona-personality-saved')).toHaveTextContent(enDictionary.personaPersonality.saved));
    const bodies = calls.filter((call) => call.method === 'PUT').map((call) => call.body as { markdown: string; expectedVersion: number; writeId: string });
    expect(bodies.map((body) => body.markdown)).toEqual([draft, draft]);
    expect(bodies.map((body) => body.expectedVersion)).toEqual([1, 2]);
    expect(bodies[1]?.writeId).not.toBe(bodies[0]?.writeId);
  });

  it('keeps the draft in the editor when the save fails with a 400', async () => {
    const draft = '# Personality\n\n## Tone\n\nMine, unsaved\n';
    stubFetch({
      get: () => Response.json({ success: true, personalityMarkdown: STORED_MARKDOWN, personalityUpdatedAt: null, version: 1 }),
      put: () => Response.json({ success: false, error: 'markdown: tone is too long', code: null }, { status: 400 }),
    });
    renderSection(PERSONA_ID);
    await waitFor(() => expect(markdown()).toHaveValue(STORED_MARKDOWN));
    fireEvent.change(markdown(), { target: { value: draft } });
    fireEvent.click(screen.getByTestId('persona-personality-save'));
    expect(await screen.findByText(/markdown: tone is too long/)).toBeInTheDocument();
    expect(markdown()).toHaveValue(draft);
    expect(screen.getByTestId('persona-personality-save')).toBeEnabled();
  });

  it('keeps the unsaved draft and blocks rollback while switching tabs', async () => {
    const draft = '# Personality\n\n## Tone\n\nMine, unsaved\n';
    const version = (n: number) => ({
      version: n,
      author: 'owner',
      reason: 'initial',
      evidencePostIds: null,
      restoredFrom: null,
      createdAt: `2026-12-0${n}T10:00:00.000Z`,
      markdown: STORED_MARKDOWN,
    });
    stubFetch({ versions: () => Response.json({ success: true, versions: [version(2), version(1)], nextBefore: null }) });
    renderSection(PERSONA_ID);
    await waitFor(() => expect(markdown()).toHaveValue(STORED_MARKDOWN));
    fireEvent.change(markdown(), { target: { value: draft } });
    fireEvent.click(screen.getByTestId('persona-personality-tab-versions'));
    expect(await screen.findByTestId('persona-personality-rollback-1')).toBeDisabled();
    expect(screen.getByTestId('persona-personality-history-dirty')).toBeInTheDocument();
    expect(markdown()).not.toBeVisible();
    fireEvent.click(screen.getByTestId('persona-personality-tab-tests'));
    expect(screen.getByTestId('persona-personality-tests')).toBeInTheDocument();
    expect(markdown()).not.toBeVisible();
    fireEvent.click(screen.getByTestId('persona-personality-tab-personality'));
    expect(markdown()).toBeVisible();
    expect(markdown()).toHaveValue(draft);
  });

  it('does not show tests loading for a new persona', () => {
    stubFetch({});
    renderSection(null);
    fireEvent.click(screen.getByTestId('persona-personality-tab-tests'));
    expect(screen.getByTestId('persona-personality-save-first')).toHaveTextContent(enDictionary.personaPersonality.saveFirst);
    expect(screen.queryByText(enDictionary.personaPersonality.testsLoading)).not.toBeInTheDocument();
    expect(calls).toEqual([]);
  });

  it('shows the tests and versions tabs', async () => {
    stubFetch({});
    renderSection(PERSONA_ID);
    await waitFor(() => expect(markdown()).toBeEnabled());
    fireEvent.click(screen.getByTestId('persona-personality-tab-tests'));
    expect(screen.getByTestId('persona-personality-tests')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('persona-personality-tab-versions'));
    expect(screen.getByTestId('persona-personality-history')).toBeInTheDocument();
  });
});
