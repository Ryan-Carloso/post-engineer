import '@testing-library/jest-dom/vitest';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
const copy = enDictionary.personaBible;

function bible(tone: string) {
  return { version: 1, tone };
}

function version(
  number: number,
  author: 'owner' | 'agent',
  reason: string | null,
  restoredFrom: number | null = null,
  origin: 'direct' | 'proposal_owner' | 'proposal_auto' | 'rollback' = 'direct',
  proposalId: string | null = null,
) {
  return {
    version: number,
    author,
    origin,
    proposalId,
    reason,
    evidencePostIds: null,
    restoredFrom,
    createdAt: `2026-12-0${number}T10:00:00.000Z`,
    bible: bible(`tone ${number}`),
  };
}

interface Call {
  method: string;
  url: string;
  body: unknown;
}

interface Handlers {
  current?: { bible: unknown; bibleUpdatedAt: string | null };
  versions?: (url: string) => Response;
  rollback?: (body: unknown) => Response | Promise<Response>;
  save?: (body: unknown) => Response | Promise<Response>;
}

let calls: Call[] = [];

function stubFetch(handlers: Handlers): void {
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
      calls.push({ method, url, body });
      if (url.startsWith('/api/persona/bible/versions')) {
        return handlers.versions?.(url) ?? Response.json({ success: true, versions: [], nextBefore: null });
      }
      if (url === '/api/persona/bible/rollback') {
        return (await handlers.rollback?.(body)) ?? Response.json({ success: false }, { status: 500 });
      }
      if (method === 'PUT') {
        return (await handlers.save?.(body)) ?? Response.json({ success: false }, { status: 500 });
      }
      return Response.json({ success: true, ...(handlers.current ?? { bible: bible('tone 3'), bibleUpdatedAt: '2026-12-03T10:00:00.000Z' }) });
    }),
  );
}

function renderSection(): void {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  render(<PersonaBibleSection personaId={PERSONA_ID} />, { wrapper });
}

const THREE = [version(3, 'agent', 'hooks with numbers won'), version(2, 'owner', null), version(1, 'owner', 'initial')];

function markdownEditor(): HTMLTextAreaElement {
  return screen.getByTestId('persona-bible-markdown') as HTMLTextAreaElement;
}

function toneMarkdown(tone: string): string {
  return `# Personality\n\n## Tone\n\n${tone}\n`;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('PersonaBibleHistory', () => {
  it('lists the versions with who saved them, when and why, newest first', async () => {
    stubFetch({ versions: () => Response.json({ success: true, versions: THREE, nextBefore: null }) });
    renderSection();
    const list = await screen.findByTestId('persona-bible-history-list');
    const items = within(list).getAllByRole('listitem');
    expect(items.map((item) => within(item).getByText(/^v\d$/).textContent)).toEqual(['v3', 'v2', 'v1']);
    const newest = screen.getByTestId('persona-bible-version-3');
    expect(newest).toHaveTextContent(copy.historyCurrent);
    expect(newest).toHaveTextContent(copy.historyAuthorAgent);
    expect(newest).toHaveTextContent('hooks with numbers won');
    expect(screen.queryByTestId('persona-bible-rollback-3')).not.toBeInTheDocument();
    expect(screen.getByTestId('persona-bible-version-2')).toHaveTextContent(copy.historyAuthorOwner);
    expect(screen.getByTestId('persona-bible-version-2')).toHaveTextContent(copy.historyNoReason);
    expect(screen.getByTestId('persona-bible-version-1')).toHaveTextContent('initial');
    expect(screen.getByTestId('persona-bible-rollback-2')).toHaveTextContent(copy.rollback);
    const diff3 = screen.getByTestId('persona-bible-version-diff-3');
    expect(diff3).toHaveTextContent(copy.tone);
    expect(diff3).toHaveTextContent(`${copy.historyBefore} tone 2`);
    expect(diff3).toHaveTextContent(`${copy.historyAfter} tone 3`);
    const diff2 = screen.getByTestId('persona-bible-version-diff-2');
    expect(diff2).toHaveTextContent(`${copy.historyBefore} tone 1`);
    expect(diff2).toHaveTextContent(`${copy.historyAfter} tone 2`);
    expect(screen.queryByTestId('persona-bible-version-diff-1')).not.toBeInTheDocument();
    expect(calls).toContainEqual({ method: 'GET', url: `/api/persona/bible/versions?personaId=${PERSONA_ID}`, body: undefined });
  });

  it('says a version was restored only from its restoredFrom, never from its reason text', async () => {
    stubFetch({
      versions: () =>
        Response.json({
          success: true,
          versions: [version(3, 'owner', null, 1, 'rollback'), version(2, 'agent', 'rollback to v1'), version(1, 'owner', 'initial')],
          nextBefore: null,
        }),
    });
    renderSection();
    expect(await screen.findByTestId('persona-bible-version-3')).toHaveTextContent('Restored v1');
    expect(screen.getByTestId('persona-bible-version-2')).toHaveTextContent('rollback to v1');
    expect(screen.getByTestId('persona-bible-version-2')).not.toHaveTextContent('Restored');
  });

  it('shows where a version came from from its origin, never from its reason text', async () => {
    stubFetch({
      versions: () =>
        Response.json({
          success: true,
          versions: [
            version(4, 'agent', 'shipped, approved by owner'),
            version(3, 'agent', 'A/B test t3 won (clear)', null, 'proposal_auto', 'prop-3'),
            version(2, 'agent', 'A/B test t2 won (clear)', null, 'proposal_owner', 'prop-2'),
            version(1, 'owner', 'initial'),
          ],
          nextBefore: null,
        }),
    });
    renderSection();
    const direct = await screen.findByTestId('persona-bible-version-4');
    expect(direct).toHaveTextContent(copy.historyOriginDirect);
    expect(direct).not.toHaveTextContent(copy.historyOriginProposalOwner);
    expect(direct).not.toHaveTextContent(copy.historyOriginProposalAuto);
    expect(screen.getByTestId('persona-bible-version-3')).toHaveTextContent(copy.historyOriginProposalAuto);
    expect(screen.getByTestId('persona-bible-version-2')).toHaveTextContent(copy.historyOriginProposalOwner);
    expect(screen.getByTestId('persona-bible-version-2')).not.toHaveTextContent(copy.historyOriginDirect);
  });

  it('shows an empty history and offers every version once the bible was cleared', async () => {
    stubFetch({});
    renderSection();
    expect(await screen.findByTestId('persona-bible-history-empty')).toHaveTextContent(copy.historyEmpty);

    vi.unstubAllGlobals();
    stubFetch({
      current: { bible: null, bibleUpdatedAt: null },
      versions: () => Response.json({ success: true, versions: [version(1, 'owner', 'initial')], nextBefore: null }),
    });
    renderSection();
    expect(await screen.findByTestId('persona-bible-rollback-1')).toBeInTheDocument();
    expect(screen.queryByText(copy.historyCurrent)).not.toBeInTheDocument();
  });

  it('loads older versions with the before cursor', async () => {
    stubFetch({
      versions: (url) =>
        url.includes('before=2')
          ? Response.json({ success: true, versions: [version(1, 'owner', 'initial')], nextBefore: null })
          : Response.json({ success: true, versions: THREE.slice(0, 2), nextBefore: 2 }),
    });
    renderSection();
    fireEvent.click(await screen.findByTestId('persona-bible-history-more'));
    expect(await screen.findByTestId('persona-bible-version-1')).toBeInTheDocument();
    expect(calls).toContainEqual({ method: 'GET', url: `/api/persona/bible/versions?personaId=${PERSONA_ID}&before=2`, body: undefined });
    expect(screen.queryByTestId('persona-bible-history-more')).not.toBeInTheDocument();
  });

  it('asks to confirm, can be cancelled, and sends nothing until confirmed', async () => {
    stubFetch({ versions: () => Response.json({ success: true, versions: THREE, nextBefore: null }) });
    renderSection();
    fireEvent.click(await screen.findByTestId('persona-bible-rollback-2'));
    expect(screen.getByText('Restore v2? The current version stays in the history.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: copy.rollbackCancel }));
    expect(screen.queryByTestId('persona-bible-rollback-confirm-2')).not.toBeInTheDocument();
    expect(calls.filter((call) => call.method === 'POST')).toEqual([]);
  });

  it('shows the old bible at once, then confirms the new version and refreshes the history', async () => {
    const resolvers: Array<(response: Response) => void> = [];
    let listed = THREE;
    stubFetch({
      versions: () => Response.json({ success: true, versions: listed, nextBefore: null }),
      rollback: () => new Promise<Response>((resolve) => {
        resolvers.push(resolve);
      }),
    });
    renderSection();
    await waitFor(() => expect(markdownEditor()).toHaveValue(toneMarkdown('tone 3')));
    fireEvent.click(await screen.findByTestId('persona-bible-rollback-2'));
    fireEvent.click(screen.getByTestId('persona-bible-rollback-confirm-2'));

    await waitFor(() => expect(markdownEditor()).toHaveValue(toneMarkdown('tone 2')));
    expect(calls.find((call) => call.method === 'POST')).toEqual({
      method: 'POST',
      url: '/api/persona/bible/rollback',
      body: { personaId: PERSONA_ID, version: 2 },
    });

    listed = [version(4, 'owner', null, 2, 'rollback'), ...THREE];
    expect(resolvers).toHaveLength(1);
    resolvers[0](Response.json({ success: true, bible: bible('tone 2'), bibleUpdatedAt: '2026-12-04T10:00:00.000Z', version: 4, restoredFrom: 2 }));
    expect(await screen.findByTestId('persona-bible-rollback-done')).toHaveTextContent('Done: v2 is back, saved as v4.');
    expect(await screen.findByTestId('persona-bible-version-4')).toHaveTextContent('Restored v2');
    expect(markdownEditor()).toHaveValue(toneMarkdown('tone 2'));
  });

  it('keeps Save disabled while a restore is running', async () => {
    const resolvers: Array<(response: Response) => void> = [];
    stubFetch({
      versions: () => Response.json({ success: true, versions: THREE, nextBefore: null }),
      rollback: () => new Promise<Response>((resolve) => {
        resolvers.push(resolve);
      }),
    });
    renderSection();
    fireEvent.click(await screen.findByTestId('persona-bible-rollback-2'));
    fireEvent.click(screen.getByTestId('persona-bible-rollback-confirm-2'));
    await waitFor(() => expect(screen.getByTestId('persona-bible-save')).toBeDisabled());
    expect(markdownEditor()).toBeDisabled();
    resolvers[0](Response.json({ success: true, bible: bible('tone 2'), bibleUpdatedAt: '2026-12-04T10:00:00.000Z', version: 4, restoredFrom: 2 }));
    await waitFor(() => expect(screen.getByTestId('persona-bible-save')).toBeEnabled());
  });

  it('keeps every restore button disabled while a save is running', async () => {
    const resolvers: Array<(response: Response) => void> = [];
    stubFetch({
      versions: () => Response.json({ success: true, versions: THREE, nextBefore: null }),
      save: () => new Promise<Response>((resolve) => {
        resolvers.push(resolve);
      }),
    });
    renderSection();
    fireEvent.click(await screen.findByTestId('persona-bible-rollback-2'));
    fireEvent.click(screen.getByTestId('persona-bible-save'));
    await waitFor(() => expect(screen.getByTestId('persona-bible-rollback-confirm-2')).toBeDisabled());
    expect(screen.getByTestId('persona-bible-rollback-1')).toBeDisabled();
    expect(calls.filter((call) => call.url === '/api/persona/bible/rollback')).toEqual([]);
    resolvers[0](Response.json({ success: true, bible: bible('tone 3'), bibleUpdatedAt: '2026-12-04T10:00:00.000Z', version: 3 }));
    await waitFor(() => expect(screen.getByTestId('persona-bible-rollback-1')).toBeEnabled());
  });

  it('blocks restoring while the editor has unsaved edits and explains why', async () => {
    stubFetch({ versions: () => Response.json({ success: true, versions: THREE, nextBefore: null }) });
    renderSection();
    await waitFor(() => expect(markdownEditor()).toHaveValue(toneMarkdown('tone 3')));
    expect(await screen.findByTestId('persona-bible-rollback-2')).toBeEnabled();
    expect(screen.queryByTestId('persona-bible-history-dirty')).not.toBeInTheDocument();

    fireEvent.change(markdownEditor(), { target: { value: toneMarkdown('tone 3 and a bit') } });
    expect(screen.getByTestId('persona-bible-history-dirty')).toHaveTextContent(copy.historyDirtyHint);
    expect(screen.getByTestId('persona-bible-rollback-2')).toBeDisabled();
    expect(screen.getByTestId('persona-bible-rollback-1')).toBeDisabled();
    fireEvent.click(screen.getByTestId('persona-bible-rollback-2'));
    expect(screen.queryByTestId('persona-bible-rollback-confirm-2')).not.toBeInTheDocument();

    fireEvent.change(markdownEditor(), { target: { value: toneMarkdown('tone 3') } });
    expect(screen.queryByTestId('persona-bible-history-dirty')).not.toBeInTheDocument();
    expect(screen.getByTestId('persona-bible-rollback-2')).toBeEnabled();
    expect(calls.filter((call) => call.method === 'POST')).toEqual([]);
  });

  it('gives no unsaved-edits hint when there is no version to restore', async () => {
    stubFetch({ versions: () => Response.json({ success: true, versions: [version(3, 'owner', null)], nextBefore: null }) });
    renderSection();
    await screen.findByTestId('persona-bible-version-3');
    fireEvent.change(markdownEditor(), { target: { value: toneMarkdown('edited') } });
    expect(screen.queryByTestId('persona-bible-history-dirty')).not.toBeInTheDocument();
  });

  it('puts the current bible back and explains when the rollback fails', async () => {
    stubFetch({
      versions: () => Response.json({ success: true, versions: THREE, nextBefore: null }),
      rollback: () => Response.json({ success: false, code: 'PERSONA_BIBLE_VERSION_NOT_FOUND' }, { status: 404 }),
    });
    renderSection();
    await waitFor(() => expect(markdownEditor()).toHaveValue(toneMarkdown('tone 3')));
    fireEvent.click(await screen.findByTestId('persona-bible-rollback-2'));
    fireEvent.click(screen.getByTestId('persona-bible-rollback-confirm-2'));
    expect(await screen.findByText(copy.rollbackError)).toBeInTheDocument();
    expect(markdownEditor()).toHaveValue(toneMarkdown('tone 3'));
    await waitFor(() => expect(calls.filter((call) => call.method === 'GET' && call.url.startsWith('/api/persona/bible?'))).toHaveLength(2));
  });

  it('shows the server bible after a failed rollback, in case it went through', async () => {
    let current = { bible: bible('tone 3'), bibleUpdatedAt: '2026-12-03T10:00:00.000Z' };
    stubFetch({
      get current() {
        return current;
      },
      versions: () => Response.json({ success: true, versions: THREE, nextBefore: null }),
      rollback: () => {
        current = { bible: bible('tone 2'), bibleUpdatedAt: '2026-12-04T10:00:00.000Z' };
        return Response.json({ success: false }, { status: 502 });
      },
    });
    renderSection();
    await waitFor(() => expect(markdownEditor()).toHaveValue(toneMarkdown('tone 3')));
    fireEvent.click(await screen.findByTestId('persona-bible-rollback-2'));
    fireEvent.click(screen.getByTestId('persona-bible-rollback-confirm-2'));
    expect(await screen.findByText(copy.rollbackError)).toBeInTheDocument();
    await waitFor(() => expect(markdownEditor()).toHaveValue(toneMarkdown('tone 2')));
  });

  it('says when the history cannot be loaded', async () => {
    stubFetch({ versions: () => Response.json({ success: false }, { status: 500 }) });
    renderSection();
    expect(await screen.findByText(copy.historyLoadError)).toBeInTheDocument();
  });
});
