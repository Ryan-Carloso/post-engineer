import '@testing-library/jest-dom/vitest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { enDictionary } from '@/lib/i18n';
import type { PersonaPersonalityProposal } from '@/lib/contracts/persona-personality';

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
vi.mock('@/lib/persona-personality-proposals-api', () => ({
  usePersonaPersonalityProposalsQuery: vi.fn(),
  useDecideProposalMutation: vi.fn(),
}));

import { PersonaPersonalityProposals } from '../persona-personality-proposals';
import {
  useDecideProposalMutation,
  usePersonaPersonalityProposalsQuery,
} from '@/lib/persona-personality-proposals-api';

const copy = enDictionary.personaPersonality;
const PERSONA_ID = '11111111-1111-4111-8111-111111111111';
const mutate = vi.fn();

function proposal(overrides: Partial<PersonaPersonalityProposal> = {}): PersonaPersonalityProposal {
  return {
    id: 'proposal-1',
    personaId: PERSONA_ID,
    experimentId: 'test-1',
    layer: 'style',
    status: 'pending',
    reason: 'tone won',
    decidedBy: null,
    appliedVersion: null,
    createdAt: '2026-12-20T10:00:00.000Z',
    decidedAt: null,
    fields: [{ field: 'tone', layer: 'style', before: 'bold', after: null }],
    test: {
      id: 'test-1',
      hypothesis: 'Calm hooks keep viewers',
      label: 'indicative',
      winner: null,
      pairs: 4,
      postsA: 5,
      postsB: 3,
      difference: null,
    },
    ...overrides,
  } as PersonaPersonalityProposal;
}

function mockQuery(state: Record<string, unknown>): void {
  vi.mocked(usePersonaPersonalityProposalsQuery).mockReturnValue({
    isPending: false,
    isError: false,
    data: undefined,
    ...state,
  } as never);
}

function mockDecide(isPending = false): void {
  vi.mocked(useDecideProposalMutation).mockReturnValue({ mutate, isPending } as never);
}

function renderProposals(draftDirty = false): void {
  render(<PersonaPersonalityProposals personaId={PERSONA_ID} draftDirty={draftDirty} />);
}

beforeEach(() => {
  vi.clearAllMocks();
  mockQuery({});
  mockDecide();
});

describe('PersonaPersonalityProposals states', () => {
  it('shows the loading line and no empty line while pending', () => {
    mockQuery({ isPending: true });
    renderProposals();
    expect(screen.getByText(copy.proposalsTitle)).toBeInTheDocument();
    expect(screen.getByText(copy.proposalsNote)).toBeInTheDocument();
    expect(screen.getByText(copy.proposalsLoading)).toBeInTheDocument();
    expect(screen.queryByTestId('persona-personality-proposals-empty')).not.toBeInTheDocument();
  });

  it('shows the load error on failure', () => {
    mockQuery({ isError: true });
    renderProposals();
    expect(screen.getByText(copy.proposalsLoadError)).toBeInTheDocument();
    expect(screen.queryByText(copy.proposalsLoading)).not.toBeInTheDocument();
    expect(screen.queryByTestId('persona-personality-proposals-empty')).not.toBeInTheDocument();
  });

  it('shows the empty line and hides the dirty hint when nothing waits', () => {
    mockQuery({ data: [] });
    renderProposals(true);
    expect(screen.getByTestId('persona-personality-proposals-empty')).toHaveTextContent(copy.proposalsEmpty);
    expect(screen.queryByTestId('persona-personality-proposals-dirty')).not.toBeInTheDocument();
  });

  it('renders a style proposal with dashes for a missing winner and difference', () => {
    mockQuery({ data: [proposal()] });
    renderProposals();
    const item = screen.getByTestId('persona-personality-proposal-proposal-1');
    expect(within(item).getByText(copy.proposalLayerStyle)).toBeInTheDocument();
    expect(within(item).queryByText(copy.proposalLayerCore)).not.toBeInTheDocument();
    expect(within(item).getByText('Test: Calm hooks keep viewers')).toBeInTheDocument();
    expect(
      within(item).getByText('Result a hint · winner - · 4 pairs · A 5 / B 3 posts · difference -'),
    ).toBeInTheDocument();
    expect(within(item).getByText(copy.tone)).toBeInTheDocument();
    expect(within(item).getByText(/Now:/)).toHaveTextContent('Now: bold');
    expect(within(item).getByText(/Proposed:/)).toHaveTextContent(`Proposed: ${copy.proposalEmpty}`);
    expect(screen.getByTestId('persona-personality-proposal-proposal-1-approve')).toBeEnabled();
    expect(screen.getByTestId('persona-personality-proposal-proposal-1-reject')).toBeEnabled();
  });

  it.each([
    ['clear', 'clear'],
    ['no_signal', 'no signal'],
    ['insufficient', 'insufficient'],
  ] as const)('labels a %s test result as %s', (label, text) => {
    const base = proposal();
    mockQuery({ data: [proposal({ test: { ...base.test, label, winner: 'B', difference: -2.5 } })] });
    renderProposals();
    expect(
      screen.getByText(`Result ${text} · winner B · 4 pairs · A 5 / B 3 posts · difference -2.5`),
    ).toBeInTheDocument();
  });

  it('confirms only the chosen proposal and cancels without deciding', () => {
    mockQuery({ data: [proposal(), proposal({ id: 'proposal-2' })] });
    renderProposals();
    fireEvent.click(screen.getByTestId('persona-personality-proposal-proposal-1-approve'));
    expect(screen.getByText(copy.proposalConfirmApprove)).toBeInTheDocument();
    expect(screen.getByTestId('persona-personality-proposal-proposal-1-confirm')).toBeEnabled();
    expect(screen.queryByTestId('persona-personality-proposal-proposal-1-approve')).not.toBeInTheDocument();
    expect(screen.getByTestId('persona-personality-proposal-proposal-2-approve')).toBeInTheDocument();
    expect(screen.queryByTestId('persona-personality-proposal-proposal-2-confirm')).not.toBeInTheDocument();

    fireEvent.click(screen.getByText(copy.rollbackCancel));
    expect(mutate).not.toHaveBeenCalled();
    expect(screen.getByTestId('persona-personality-proposal-proposal-1-approve')).toBeInTheDocument();
    expect(screen.queryByText(copy.proposalConfirmApprove)).not.toBeInTheDocument();
  });

  it('sends the exact approve and reject decisions after confirming', () => {
    mockQuery({ data: [proposal()] });
    renderProposals();
    fireEvent.click(screen.getByTestId('persona-personality-proposal-proposal-1-approve'));
    fireEvent.click(screen.getByTestId('persona-personality-proposal-proposal-1-confirm'));
    expect(mutate).toHaveBeenCalledTimes(1);
    expect(mutate.mock.calls[0]?.[0]).toEqual({ id: 'proposal-1', approve: true });

    fireEvent.click(screen.getByTestId('persona-personality-proposal-proposal-1-reject'));
    expect(screen.getByText(copy.proposalConfirmReject)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('persona-personality-proposal-proposal-1-confirm'));
    expect(mutate).toHaveBeenCalledTimes(2);
    expect(mutate.mock.calls[1]?.[0]).toEqual({ id: 'proposal-1', approve: false });
  });

  it('shows the decision error only after a failed decision', () => {
    mockQuery({ data: [proposal()] });
    mutate.mockImplementation((_decision: unknown, options: { onError: () => void }) => options.onError());
    renderProposals();
    expect(screen.queryByText(copy.decisionError)).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('persona-personality-proposal-proposal-1-reject'));
    fireEvent.click(screen.getByTestId('persona-personality-proposal-proposal-1-confirm'));
    expect(screen.getByText(copy.decisionError)).toBeInTheDocument();
  });

  it('disables both decisions while one is pending or the draft is dirty', () => {
    mockQuery({ data: [proposal()] });
    mockDecide(true);
    const { unmount } = render(<PersonaPersonalityProposals personaId={PERSONA_ID} draftDirty={false} />);
    expect(screen.getByTestId('persona-personality-proposal-proposal-1-approve')).toBeDisabled();
    expect(screen.getByTestId('persona-personality-proposal-proposal-1-reject')).toBeDisabled();
    expect(screen.queryByTestId('persona-personality-proposals-dirty')).not.toBeInTheDocument();
    unmount();

    mockDecide(false);
    renderProposals(true);
    expect(screen.getByTestId('persona-personality-proposals-dirty')).toHaveTextContent(copy.proposalDirtyHint);
    expect(screen.getByTestId('persona-personality-proposal-proposal-1-approve')).toBeDisabled();
    expect(screen.getByTestId('persona-personality-proposal-proposal-1-reject')).toBeDisabled();
  });
});
