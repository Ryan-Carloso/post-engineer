import '@testing-library/jest-dom/vitest';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { enDictionary } from '@/lib/i18n';
import { PERSONA_MEMORY_MAX_PER_PERSONA } from '@/lib/contracts/persona-memory';
import { PersonaMemorySection } from '../persona-sections';
import { chooseOption } from '@/test/choose-option';

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    t: (key: string, vars?: Record<string, string | number>) => {
      const [section, name] = key.split('.');
      const template = (enDictionary as unknown as Record<string, Record<string, string>>)[section][name];
      return template.replace(/\{(\w+)\}/g, (_match, variable: string) => String(vars?.[variable] ?? ''));
    },
    locale: 'en',
  }),
}));

const PERSONA_ID = '11111111-1111-4111-8111-111111111111';
const PINNED = {
  id: '33333333-3333-4333-8333-333333333333',
  personaId: PERSONA_ID,
  kind: 'decision',
  content: 'Never talk politics.',
  source: 'web',
  pinned: true,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
};
const LEARNING = { ...PINNED, id: '44444444-4444-4444-8444-444444444444', kind: 'learning', content: 'Prices in euros win.', source: 'sonnet-bot', pinned: false };

interface Call {
  method: string;
  url: string;
  body: unknown;
}

let calls: Call[] = [];

function listResponse(memories: unknown[]): Response {
  return Response.json({ success: true, memories, total: memories.length });
}

function stubFetch(handler: (call: Call) => Response | undefined): void {
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const call = { method: init?.method ?? 'GET', url, body: typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined };
      calls.push(call);
      return handler(call) ?? listResponse([PINNED, LEARNING]);
    }),
  );
}

function renderSection(personaId: string | null): void {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  render(<PersonaMemorySection personaId={personaId} />, { wrapper });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('PersonaMemorySection', () => {
  it('asks to save a new persona first and never fetches', () => {
    stubFetch(() => undefined);
    renderSection(null);
    expect(screen.getByTestId('persona-memory-save-first')).toHaveTextContent(enDictionary.personaMemory.saveFirst);
    expect(calls).toEqual([]);
  });

  it('lists memories with kind, pin state, source and count', async () => {
    stubFetch(() => undefined);
    renderSection(PERSONA_ID);
    expect(await screen.findByText('Never talk politics.')).toBeInTheDocument();
    expect(calls[0]?.url).toBe(`/api/persona/memory?personaId=${PERSONA_ID}&limit=${PERSONA_MEMORY_MAX_PER_PERSONA}`);
    const pinned = screen.getByTestId(`persona-memory-item-${PINNED.id}`);
    expect(pinned).toHaveTextContent(enDictionary.personaMemory.kindDecision);
    expect(pinned).toHaveTextContent(enDictionary.personaMemory.pinned);
    expect(screen.getByTestId(`persona-memory-item-${LEARNING.id}`)).toHaveTextContent('sonnet-bot');
    expect(screen.getByTestId('persona-memory-count')).toHaveTextContent(`2 of ${PERSONA_MEMORY_MAX_PER_PERSONA} memories`);
  });

  it('shows the empty state', async () => {
    stubFetch(() => listResponse([]));
    renderSection(PERSONA_ID);
    expect(await screen.findByTestId('persona-memory-empty')).toHaveTextContent(enDictionary.personaMemory.empty);
  });

  it('adds a trimmed memory with the chosen kind and pin, then clears the form', async () => {
    stubFetch((call) => (call.method === 'POST' ? Response.json({ success: true, memory: LEARNING }, { status: 201 }) : undefined));
    renderSection(PERSONA_ID);
    await screen.findByText('Never talk politics.');
    const add = screen.getByTestId('persona-memory-add');
    expect(add).toBeDisabled();
    await chooseOption(enDictionary.personaMemory.kindLabel, enDictionary.personaMemory.kindNote);
    fireEvent.change(screen.getByTestId('persona-memory-content'), { target: { value: '  Film on Tuesdays.  ' } });
    fireEvent.click(screen.getByTestId('persona-memory-pinned'));
    fireEvent.click(add);
    await waitFor(() => expect((screen.getByTestId('persona-memory-content') as HTMLTextAreaElement).value).toBe(''));
    expect(calls.find((call) => call.method === 'POST')).toEqual({
      method: 'POST',
      url: '/api/persona/memory',
      body: { personaId: PERSONA_ID, kind: 'note', content: 'Film on Tuesdays.', pinned: true },
    });
    await waitFor(() => expect(calls.filter((call) => call.method === 'GET')).toHaveLength(2));
  });

  it.each([
    [Response.json({ success: false, code: 'PERSONA_MEMORY_LIMIT_REACHED', error: 'full' }, { status: 409 }), `already has ${PERSONA_MEMORY_MAX_PER_PERSONA} memories`],
    [Response.json({ success: false, code: 'VALIDATION_FAILED', error: 'content: too long' }, { status: 400 }), 'Check the memory: content: too long'],
    [Response.json({ success: false }, { status: 500 }), enDictionary.personaMemory.errAdd],
  ])('explains a failed add (%#)', async (response, message) => {
    stubFetch((call) => (call.method === 'POST' ? response : undefined));
    renderSection(PERSONA_ID);
    await screen.findByText('Never talk politics.');
    fireEvent.change(screen.getByTestId('persona-memory-content'), { target: { value: 'x' } });
    fireEvent.click(screen.getByTestId('persona-memory-add'));
    expect(await screen.findByText(message, { exact: false })).toBeInTheDocument();
  });

  it('pins, unpins and deletes by id', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    stubFetch((call) => (call.method === 'GET' ? undefined : Response.json({ success: true, memory: PINNED, id: PINNED.id })));
    renderSection(PERSONA_ID);
    await screen.findByText('Never talk politics.');
    fireEvent.click(screen.getByTestId(`persona-memory-pin-${PINNED.id}`));
    await waitFor(() => expect(calls.some((call) => call.method === 'PATCH')).toBe(true));
    expect(calls.find((call) => call.method === 'PATCH')).toEqual({ method: 'PATCH', url: `/api/persona/memory/${PINNED.id}`, body: { pinned: false } });
    await waitFor(() => expect(screen.getByTestId(`persona-memory-pin-${LEARNING.id}`)).not.toBeDisabled());
    fireEvent.click(screen.getByTestId(`persona-memory-pin-${LEARNING.id}`));
    await waitFor(() => expect(calls.filter((call) => call.method === 'PATCH')).toHaveLength(2));
    expect(calls.filter((call) => call.method === 'PATCH')[1]?.body).toEqual({ pinned: true });
    await waitFor(() => expect(screen.getByTestId(`persona-memory-delete-${LEARNING.id}`)).not.toBeDisabled());
    fireEvent.click(screen.getByTestId(`persona-memory-delete-${LEARNING.id}`));
    await waitFor(() => expect(calls.some((call) => call.method === 'DELETE')).toBe(true));
    expect(calls.find((call) => call.method === 'DELETE')?.url).toBe(`/api/persona/memory/${LEARNING.id}`);
  });

  it('explains a failed change', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    stubFetch((call) => (call.method === 'DELETE' ? Response.json({ success: false }, { status: 500 }) : undefined));
    renderSection(PERSONA_ID);
    await screen.findByText('Never talk politics.');
    fireEvent.click(screen.getByTestId(`persona-memory-delete-${PINNED.id}`));
    expect(await screen.findByText(enDictionary.personaMemory.errChange)).toBeInTheDocument();
  });

  it('shows a load error with a retry', async () => {
    let fail = true;
    stubFetch(() => (fail ? Response.json({ success: false }, { status: 500 }) : undefined));
    renderSection(PERSONA_ID);
    expect(await screen.findByText(enDictionary.personaMemory.loadError)).toBeInTheDocument();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: enDictionary.persona.tryAgain }));
    expect(await screen.findByText('Never talk politics.')).toBeInTheDocument();
  });

  it('refuses a malformed list payload', async () => {
    stubFetch(() => Response.json({ success: true, memories: [{ id: 1 }], total: 1 }));
    renderSection(PERSONA_ID);
    expect(await screen.findByText(enDictionary.personaMemory.loadError)).toBeInTheDocument();
  });
});
