import '@testing-library/jest-dom/vitest';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { enDictionary } from '@/lib/i18n';
import { PersonaPersonalityProposals } from '../persona-personality-proposals';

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
const copy = enDictionary.personaPersonality;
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
interface Handlers {
  proposals?: () => Response;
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
      if (url.startsWith('/api/persona/personality/proposals')) return handlers.proposals?.() ?? Response.json({ success: true, proposals: [PROPOSAL] });
      return Response.json({ success: false }, { status: 500 });
    }),
  );
}

function renderProposals(draftDirty = false): void {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  render(<PersonaPersonalityProposals personaId={PERSONA_ID} draftDirty={draftDirty} />, { wrapper });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('PersonaPersonalityProposals', () => {
  it('shows each pending proposal with its layer, test result and diff per field', async () => {
    stubFetch({});
    renderProposals();
    const item = await screen.findByTestId(`persona-personality-proposal-${PROPOSAL_ID}`);
    expect(within(item).getByText(copy.proposalLayerCore)).toBeInTheDocument();
    expect(within(item).getByText('Test: Questions keep viewers')).toBeInTheDocument();
    expect(within(item).getByText(/Result clear · winner Question · 10 pairs · A 10 \/ B 10 posts · difference 6.5/)).toBeInTheDocument();
    expect(within(item).getByText('Ana teaches money')).toBeInTheDocument();
    expect(within(item).getByText('Ana asks questions')).toBeInTheDocument();
    expect(within(item).getByText('bora · partiu')).toBeInTheDocument();
    expect(within(item).getByText(copy.proposalEmpty)).toBeInTheDocument();
  });

  it('approves a proposal after the confirm and removes it at once', async () => {
    let release: ((response: Response) => void) | undefined;
    stubFetch({ decide: () => new Promise<Response>((resolve) => { release = resolve; }) });
    renderProposals();
    fireEvent.click(await screen.findByTestId(`persona-personality-proposal-${PROPOSAL_ID}-approve`));
    expect(screen.getByText(copy.proposalConfirmApprove)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId(`persona-personality-proposal-${PROPOSAL_ID}-confirm`));
    await waitFor(() => expect(screen.queryByTestId(`persona-personality-proposal-${PROPOSAL_ID}`)).not.toBeInTheDocument());
    expect(posted).toEqual([`/api/persona/personality/proposals/${PROPOSAL_ID}/approve`]);
    release?.(Response.json({ success: true, proposal: { ...PROPOSAL, status: 'applied', decidedBy: 'owner', appliedVersion: 4, decidedAt: '2026-12-12T00:00:00Z' } }));
  });

  it('puts the proposal back and says so when the rejection fails', async () => {
    stubFetch({ decide: () => Response.json({ success: false }, { status: 500 }) });
    renderProposals();
    fireEvent.click(await screen.findByTestId(`persona-personality-proposal-${PROPOSAL_ID}-reject`));
    expect(screen.getByText(copy.proposalConfirmReject)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId(`persona-personality-proposal-${PROPOSAL_ID}-confirm`));
    expect(await screen.findByText(copy.decisionError)).toBeInTheDocument();
    expect(await screen.findByTestId(`persona-personality-proposal-${PROPOSAL_ID}`)).toBeInTheDocument();
    expect(posted).toEqual([`/api/persona/personality/proposals/${PROPOSAL_ID}/reject`]);
  });

  it('keeps the decision buttons disabled while the personality has unsaved edits', async () => {
    stubFetch({});
    renderProposals(true);
    expect(await screen.findByTestId(`persona-personality-proposal-${PROPOSAL_ID}-approve`)).toBeDisabled();
    expect(screen.getByTestId('persona-personality-proposals-dirty')).toBeInTheDocument();
  });

  it('says when no proposal waits', async () => {
    stubFetch({ proposals: () => Response.json({ success: true, proposals: [] }) });
    renderProposals();
    expect(await screen.findByTestId('persona-personality-proposals-empty')).toBeInTheDocument();
  });

  it('reports a list that fails to load', async () => {
    stubFetch({ proposals: () => Response.json({ success: false }, { status: 500 }) });
    renderProposals();
    expect(await screen.findByText(copy.proposalsLoadError)).toBeInTheDocument();
  });

});
