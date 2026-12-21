import '@testing-library/jest-dom/vitest';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { enDictionary } from '@/lib/i18n';
import { PersonaPersonalitySection } from '../persona-sections';

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({ t: (key: string, vars?: Record<string, string>) => {
    const [section, name] = key.split('.');
    const template = (enDictionary as unknown as Record<string, Record<string, string>>)[section][name];
    return template.replace(/\{(\w+)\}/g, (_m, v: string) => vars?.[v] ?? '');
  }, locale: 'en' }),
}));

const PERSONA_ID = '11111111-1111-4111-8111-111111111111';
const version = (n: number, tone: string) => ({ version: n, author: 'owner', reason: 'initial', evidencePostIds: null, restoredFrom: null, createdAt: `2026-12-0${n}T10:00:00Z`, markdown: `# Personality\n\n## Tone\n\n${tone}\n` });
const calls: Array<{ method: string; url: string; body: unknown }> = [];

function stubFetch(versions = [version(2, 'tone 2'), version(1, 'tone 1')]): void {
  calls.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    calls.push({ method, url, body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
    if (url.startsWith('/api/persona/personality/versions')) return Response.json({ success: true, versions, nextBefore: null });
    if (url === '/api/persona/personality/rollback') return Response.json({ success: true, personalityMarkdown: version(1, 'tone 1').markdown, personalityUpdatedAt: '2026-12-04T10:00:00Z', version: 3, restoredFrom: 1 });
    if (url.startsWith('/api/persona/personality/proposals')) return Response.json({ success: true, proposals: [] });
    if (url.startsWith('/api/experiments/tests')) return Response.json({ success: true, tests: [] });
    if (method === 'PUT') return Response.json({ success: true, personalityMarkdown: version(2, 'tone 2').markdown, personalityUpdatedAt: '2026-12-04T10:00:00Z', version: 2 });
    return Response.json({ success: true, personalityMarkdown: version(2, 'tone 2').markdown, personalityUpdatedAt: '2026-12-03T10:00:00Z', version: 2 });
  }));
}

function renderSection(): void {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  render(<PersonaPersonalitySection personaId={PERSONA_ID} />, { wrapper });
}

afterEach(() => vi.unstubAllGlobals());

describe('PersonaPersonalitySection versions', () => {
  it('shows the diff against the older version and restores it', async () => {
    stubFetch();
    renderSection();
    await waitFor(() => expect(screen.getByTestId('persona-personality-markdown')).toHaveValue(version(2, 'tone 2').markdown));
    fireEvent.click(screen.getByTestId('persona-personality-tab-versions'));
    const diff = await screen.findByTestId('persona-personality-version-diff-2');
    expect(diff).toHaveTextContent(enDictionary.personaPersonality.tone);
    expect(diff).toHaveTextContent('Before: tone 1');
    expect(diff).toHaveTextContent('After: tone 2');
    fireEvent.click(screen.getByTestId('persona-personality-rollback-1'));
    fireEvent.click(screen.getByTestId('persona-personality-rollback-confirm-1'));
    await waitFor(() => expect(screen.getByTestId('persona-personality-rollback-done')).toBeInTheDocument());
    expect(calls.find((call) => call.method === 'POST')?.url).toBe('/api/persona/personality/rollback');
  });
});
