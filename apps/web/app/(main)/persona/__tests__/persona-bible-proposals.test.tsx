import '@testing-library/jest-dom/vitest';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { enDictionary } from '@/lib/i18n';
import { PersonaBibleProposals } from '../persona-bible-proposals';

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
const TEST_ID = '33333333-3333-4333-8333-333333333333';
const PROPOSAL_ID = '44444444-4444-4444-8444-444444444444';
const copy = enDictionary.personaBible;
const PROPOSAL = {
  id: PROPOSAL_ID,
  personaId: PERSONA_ID,
  experimentId: TEST_ID,
  layer: 'core',
  status: 'pending',
  reason: `A/B test ${TEST_ID}: "Question" won (clear)`,
  decidedBy: null,
  appliedVersion: null,
  createdAt: '2026-12-11T00:00:00Z',
  decidedAt: null,
  fields: [
    { field: 'summary', layer: 'core', before: 'Ana teaches money', after: 'Ana asks questions' },
    { field: 'catchphrases', layer: 'style', before: null, after: ['bora', 'partiu'] },
  ],
  test: { id: TEST_ID, hypothesis: 'Questions keep viewers', label: 'clear', winner: 'Question', pairs: 10, postsA: 10, postsB: 10, difference: 6.5 },
};
const AWAITING_ID = '55555555-5555-4555-8555-555555555555';
const AWAITING = {
  id: AWAITING_ID,
  personaId: PERSONA_ID,
  provider: 'youtube',
  accountId: 'UC-ana',
  variable: 'hook',
  metric: 'retention',
  hypothesis: 'A cold open keeps viewers',
  variantA: { name: 'Cold open', description: 'Start mid-action' },
  variantB: { name: 'Intro', description: 'Start with an intro' },
  thumbnailTag: null,
  targetPerVariant: 10,
  status: 'awaiting_owner',
  stoppedBy: null,
  queuePosition: 3,
  createdAt: '2026-12-11T00:00:00Z',
  startedAt: null,
  endedAt: null,
  result: null,
};
const RUNNING = { ...AWAITING, id: '66666666-6666-4666-8666-666666666666', status: 'running', startedAt: '2026-12-11T00:00:00Z' };

interface Handlers {
  proposals?: () => Response;
  tests?: () => Response;
  decide?: (url: string) => Response | Promise<Response>;
}

let posted: string[] = [];

function stubFetch(handlers: Handlers): void {
  posted = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        posted.push(url);
        return (await handlers.decide?.(url)) ?? Response.json({ success: false }, { status: 500 });
      }
      if (url.startsWith('/api/persona/bible/proposals')) return handlers.proposals?.() ?? Response.json({ success: true, proposals: [PROPOSAL] });
      return handlers.tests?.() ?? Response.json({ success: true, tests: [AWAITING, RUNNING] });
    }),
  );
}

function renderProposals(draftDirty = false): void {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  render(<PersonaBibleProposals personaId={PERSONA_ID} draftDirty={draftDirty} />, { wrapper });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('PersonaBibleProposals', () => {
  it('shows each pending proposal with its layer, test result and diff per field', async () => {
    stubFetch({});
    renderProposals();
    const item = await screen.findByTestId(`persona-bible-proposal-${PROPOSAL_ID}`);
    expect(within(item).getByText(copy.proposalLayerCore)).toBeInTheDocument();
    expect(within(item).getByText('Test: Questions keep viewers')).toBeInTheDocument();
    expect(within(item).getByText(/Result clear · winner Question · 10 pairs · A 10 \/ B 10 posts · difference 6.5/)).toBeInTheDocument();
    expect(within(item).getByText('Ana teaches money')).toBeInTheDocument();
    expect(within(item).getByText('Ana asks questions')).toBeInTheDocument();
    expect(within(item).getByText('bora · partiu')).toBeInTheDocument();
    expect(within(item).getByText(copy.proposalEmpty)).toBeInTheDocument();
  });

  it('approves a proposal after the confirm and removes it at once', async () => {
    let release: (response: Response) => void = () => undefined;
    stubFetch({ decide: () => new Promise<Response>((resolve) => { release = resolve; }) });
    renderProposals();
    fireEvent.click(await screen.findByTestId(`persona-bible-proposal-${PROPOSAL_ID}-approve`));
    expect(screen.getByText(copy.proposalConfirmApprove)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId(`persona-bible-proposal-${PROPOSAL_ID}-confirm`));
    await waitFor(() => expect(screen.queryByTestId(`persona-bible-proposal-${PROPOSAL_ID}`)).not.toBeInTheDocument());
    expect(posted).toEqual([`/api/persona/bible/proposals/${PROPOSAL_ID}/approve`]);
    release(Response.json({ success: true, proposal: { ...PROPOSAL, status: 'applied', decidedBy: 'owner', appliedVersion: 4, decidedAt: '2026-12-12T00:00:00Z' } }));
  });

  it('puts the proposal back and says so when the rejection fails', async () => {
    stubFetch({ decide: () => Response.json({ success: false }, { status: 500 }) });
    renderProposals();
    fireEvent.click(await screen.findByTestId(`persona-bible-proposal-${PROPOSAL_ID}-reject`));
    expect(screen.getByText(copy.proposalConfirmReject)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId(`persona-bible-proposal-${PROPOSAL_ID}-confirm`));
    expect(await screen.findByText(copy.decisionError)).toBeInTheDocument();
    expect(await screen.findByTestId(`persona-bible-proposal-${PROPOSAL_ID}`)).toBeInTheDocument();
    expect(posted).toEqual([`/api/persona/bible/proposals/${PROPOSAL_ID}/reject`]);
  });

  it('keeps the decision buttons disabled while the personality has unsaved edits', async () => {
    stubFetch({});
    renderProposals(true);
    expect(await screen.findByTestId(`persona-bible-proposal-${PROPOSAL_ID}-approve`)).toBeDisabled();
    expect(screen.getByTestId('persona-bible-proposals-dirty')).toBeInTheDocument();
  });

  it('says when no proposal waits', async () => {
    stubFetch({ proposals: () => Response.json({ success: true, proposals: [] }) });
    renderProposals();
    expect(await screen.findByTestId('persona-bible-proposals-empty')).toBeInTheDocument();
  });

  it('reports a list that fails to load', async () => {
    stubFetch({ proposals: () => Response.json({ success: false }, { status: 500 }) });
    renderProposals();
    expect(await screen.findByText(copy.proposalsLoadError)).toBeInTheDocument();
  });

  it('lists only the tests awaiting the owner and approves one', async () => {
    stubFetch({ decide: () => Response.json({ success: true, test: { ...AWAITING, status: 'queued' } }) });
    renderProposals();
    const item = await screen.findByTestId(`persona-test-awaiting-${AWAITING_ID}`);
    expect(within(item).getByText('A cold open keeps viewers')).toBeInTheDocument();
    expect(within(item).getByText('A: Cold open · B: Intro · 10 posts per variant')).toBeInTheDocument();
    expect(screen.queryByTestId(`persona-test-awaiting-${RUNNING.id}`)).not.toBeInTheDocument();
    fireEvent.click(within(item).getByTestId(`persona-test-awaiting-${AWAITING_ID}-approve`));
    fireEvent.click(screen.getByTestId(`persona-test-awaiting-${AWAITING_ID}-confirm`));
    await waitFor(() => expect(posted).toEqual([`/api/experiments/tests/${AWAITING_ID}/approve`]));
  });

  it('hides the tests block when nothing waits', async () => {
    stubFetch({ tests: () => Response.json({ success: true, tests: [RUNNING] }) });
    renderProposals();
    await screen.findByTestId(`persona-bible-proposal-${PROPOSAL_ID}`);
    expect(screen.queryByTestId('persona-tests-awaiting')).not.toBeInTheDocument();
  });
});
