'use client';

import { useState } from 'react';
import { useI18n } from '@/lib/i18n/provider';
import type { TranslationKey } from '@/lib/i18n';
import type { PersonaPersonalityField, PersonaPersonalityLayer, PersonaPersonalityProposal, PersonaPersonalityProposalField } from '@/lib/contracts/persona-personality';
import { useDecideProposalMutation, usePersonaPersonalityProposalsQuery, type OwnerDecision } from '@/lib/persona-personality-proposals-api';
import { InlineFieldError } from '@/components/ui/form-field';
import { Badge } from '@/components/ui/badge';

const FIELD_LABELS: Record<PersonaPersonalityField, TranslationKey> = {
  summary: 'personaPersonality.summary',
  backstory: 'personaPersonality.backstory',
  audience: 'personaPersonality.audience',
  tone: 'personaPersonality.tone',
  notes: 'personaPersonality.notes',
  values: 'personaPersonality.values',
  catchphrases: 'personaPersonality.catchphrases',
  avoid: 'personaPersonality.avoid',
  pillars: 'personaPersonality.pillars',
  exampleHooks: 'personaPersonality.exampleHooks',
  learnings: 'personaPersonality.learnings',
};

const LAYER_LABELS: Record<PersonaPersonalityLayer, TranslationKey> = {
  core: 'personaPersonality.proposalLayerCore',
  style: 'personaPersonality.proposalLayerStyle',
};

const LABELS: Record<PersonaPersonalityProposal['test']['label'], TranslationKey> = {
  clear: 'personaPersonality.testLabelClear',
  indicative: 'personaPersonality.testLabelIndicative',
  no_signal: 'personaPersonality.testLabelNoSignal',
  insufficient: 'personaPersonality.testLabelInsufficient',
};

const LINK_CLASS = 'text-xs font-semibold underline-offset-2 hover:underline disabled:opacity-60';

interface DecisionControlsProps {
  id: string;
  testId: string;
  confirming: OwnerDecision | null;
  busy: boolean;
  confirmKeys: { approve: TranslationKey; reject: TranslationKey };
  onAsk: (decision: OwnerDecision | null) => void;
  onConfirm: (decision: OwnerDecision) => void;
}

function DecisionControls({ id, testId, confirming, busy, confirmKeys, onAsk, onConfirm }: DecisionControlsProps) {
  const { t } = useI18n();
  if (confirming !== null && confirming.id === id) {
    return (
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <span className="text-xs text-ink">{t(confirming.approve ? confirmKeys.approve : confirmKeys.reject)}</span>
        <button type="button" onClick={() => onConfirm(confirming)} disabled={busy} data-testid={`${testId}-confirm`} className={`${LINK_CLASS} text-accent`}>
          {t('personaPersonality.decisionConfirmYes')}
        </button>
        <button type="button" onClick={() => onAsk(null)} disabled={busy} className={`${LINK_CLASS} text-muted-text`}>
          {t('personaPersonality.rollbackCancel')}
        </button>
      </div>
    );
  }
  return (
    <div className="mt-2 flex flex-wrap items-center gap-3">
      <button type="button" onClick={() => onAsk({ id, approve: true })} disabled={busy} data-testid={`${testId}-approve`} className={`${LINK_CLASS} text-accent`}>
        {t('personaPersonality.decisionApprove')}
      </button>
      <button type="button" onClick={() => onAsk({ id, approve: false })} disabled={busy} data-testid={`${testId}-reject`} className={`${LINK_CLASS} text-muted-text`}>
        {t('personaPersonality.decisionReject')}
      </button>
    </div>
  );
}

function FieldValue({ value }: { value: PersonaPersonalityProposalField['before'] }) {
  const { t } = useI18n();
  if (value === null) return <span className="text-muted-text italic">{t('personaPersonality.proposalEmpty')}</span>;
  return <span className="whitespace-pre-wrap">{typeof value === 'string' ? value : value.join(' · ')}</span>;
}

function ProposalItem({ proposal, controls }: { proposal: PersonaPersonalityProposal; controls: React.ReactNode }) {
  const { t } = useI18n();
  const test = proposal.test;
  return (
    <li className="rounded-xl border border-line p-3" data-testid={`persona-personality-proposal-${proposal.id}`}>
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={proposal.layer === 'core' ? 'warning' : 'muted'}>{t(LAYER_LABELS[proposal.layer])}</Badge>
        <span className="text-xs text-muted-text">{t('personaPersonality.proposalTest', { hypothesis: test.hypothesis })}</span>
      </div>
      <p className="mt-1 text-xs text-muted-text">
        {t('personaPersonality.proposalTestResult', {
          label: t(LABELS[test.label]),
          winner: test.winner === null ? '-' : test.winner,
          pairs: String(test.pairs),
          postsA: String(test.postsA),
          postsB: String(test.postsB),
          difference: test.difference === null ? '-' : String(test.difference),
        })}
      </p>
      <dl className="mt-2 space-y-2">
        {proposal.fields.map((field) => (
          <div key={field.field} className="text-sm">
            <dt className="font-semibold text-ink">{t(FIELD_LABELS[field.field])}</dt>
            <dd className="text-ink-soft">
              {t('personaPersonality.proposalBefore')} <FieldValue value={field.before} />
            </dd>
            <dd className="text-ink">
              {t('personaPersonality.proposalAfter')} <FieldValue value={field.after} />
            </dd>
          </div>
        ))}
      </dl>
      {controls}
    </li>
  );
}


function useDecisionState() {
  const [confirming, setConfirming] = useState<OwnerDecision | null>(null);
  const [failed, setFailed] = useState(false);
  return { confirming, setConfirming, failed, setFailed };
}

export function PersonaPersonalityProposals({ personaId, draftDirty }: { personaId: string; draftDirty: boolean }) {
  const { t } = useI18n();
  const proposals = usePersonaPersonalityProposalsQuery(personaId);
  const decideProposal = useDecideProposalMutation(personaId);
  const proposalState = useDecisionState();

  const run = (state: ReturnType<typeof useDecisionState>, decision: OwnerDecision) => {
    state.setConfirming(null);
    state.setFailed(false);
    decideProposal.mutate(decision, { onError: () => state.setFailed(true) });
  };

  return (
    <div className="space-y-4 border-t border-line pt-4" data-testid="persona-personality-proposals">
      <div className="space-y-3">
        <div>
          <h3 className="text-sm font-semibold text-ink">{t('personaPersonality.proposalsTitle')}</h3>
          <p className="text-xs text-muted-text">{t('personaPersonality.proposalsNote')}</p>
        </div>
        {proposals.isPending ? <p className="text-sm text-muted-text">{t('personaPersonality.proposalsLoading')}</p> : null}
        {proposals.isError ? <InlineFieldError message={t('personaPersonality.proposalsLoadError')} /> : null}
        {proposals.data !== undefined && proposals.data.length === 0 ? (
          <p className="text-sm text-muted-text" data-testid="persona-personality-proposals-empty">{t('personaPersonality.proposalsEmpty')}</p>
        ) : null}
        {draftDirty && proposals.data !== undefined && proposals.data.length > 0 ? (
          <p className="text-xs text-muted-text" data-testid="persona-personality-proposals-dirty">{t('personaPersonality.proposalDirtyHint')}</p>
        ) : null}
        {proposals.data !== undefined && proposals.data.length > 0 ? (
          <ol className="space-y-2">
            {proposals.data.map((proposal) => (
              <ProposalItem
                key={proposal.id}
                proposal={proposal}
                controls={
                  <DecisionControls
                    id={proposal.id}
                    testId={`persona-personality-proposal-${proposal.id}`}
                    confirming={proposalState.confirming}
                    busy={decideProposal.isPending || draftDirty}
                    confirmKeys={{ approve: 'personaPersonality.proposalConfirmApprove', reject: 'personaPersonality.proposalConfirmReject' }}
                    onAsk={proposalState.setConfirming}
                    onConfirm={(decision) => run(proposalState, decision)}
                  />
                }
              />
            ))}
          </ol>
        ) : null}
        {proposalState.failed ? <InlineFieldError message={t('personaPersonality.decisionError')} /> : null}
      </div>
    </div>
  );
}
