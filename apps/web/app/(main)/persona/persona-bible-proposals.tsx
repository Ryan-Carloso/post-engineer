'use client';

import { useState } from 'react';
import { useI18n } from '@/lib/i18n/provider';
import type { TranslationKey } from '@/lib/i18n';
import type { PersonaBibleField, PersonaBibleLayer, PersonaBibleProposal, PersonaBibleProposalField } from '@/lib/contracts/persona-bible';
import type { ExperimentTest } from '@/lib/contracts/experiment-tests';
import {
  useDecideProposalMutation,
  useDecideTestMutation,
  usePersonaBibleProposalsQuery,
  usePersonaTestsAwaitingQuery,
  type OwnerDecision,
} from '@/lib/persona-bible-proposals-api';
import { InlineFieldError } from '@/components/ui/form-field';
import { Badge } from '@/components/ui/badge';

const FIELD_LABELS: Record<PersonaBibleField, TranslationKey> = {
  summary: 'personaBible.summary',
  backstory: 'personaBible.backstory',
  audience: 'personaBible.audience',
  tone: 'personaBible.tone',
  notes: 'personaBible.notes',
  values: 'personaBible.values',
  catchphrases: 'personaBible.catchphrases',
  avoid: 'personaBible.avoid',
  pillars: 'personaBible.pillars',
  exampleHooks: 'personaBible.exampleHooks',
};

const LAYER_LABELS: Record<PersonaBibleLayer, TranslationKey> = {
  core: 'personaBible.proposalLayerCore',
  style: 'personaBible.proposalLayerStyle',
};

const LABELS: Record<PersonaBibleProposal['test']['label'], TranslationKey> = {
  clear: 'personaBible.testLabelClear',
  indicative: 'personaBible.testLabelIndicative',
  no_signal: 'personaBible.testLabelNoSignal',
  insufficient: 'personaBible.testLabelInsufficient',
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
          {t('personaBible.decisionConfirmYes')}
        </button>
        <button type="button" onClick={() => onAsk(null)} disabled={busy} className={`${LINK_CLASS} text-muted-text`}>
          {t('personaBible.rollbackCancel')}
        </button>
      </div>
    );
  }
  return (
    <div className="mt-2 flex flex-wrap items-center gap-3">
      <button type="button" onClick={() => onAsk({ id, approve: true })} disabled={busy} data-testid={`${testId}-approve`} className={`${LINK_CLASS} text-accent`}>
        {t('personaBible.decisionApprove')}
      </button>
      <button type="button" onClick={() => onAsk({ id, approve: false })} disabled={busy} data-testid={`${testId}-reject`} className={`${LINK_CLASS} text-muted-text`}>
        {t('personaBible.decisionReject')}
      </button>
    </div>
  );
}

function FieldValue({ value }: { value: PersonaBibleProposalField['before'] }) {
  const { t } = useI18n();
  if (value === null) return <span className="italic text-muted-text">{t('personaBible.proposalEmpty')}</span>;
  return <span className="whitespace-pre-wrap">{typeof value === 'string' ? value : value.join(' · ')}</span>;
}

function ProposalItem({ proposal, controls }: { proposal: PersonaBibleProposal; controls: React.ReactNode }) {
  const { t } = useI18n();
  const test = proposal.test;
  return (
    <li className="rounded-xl border border-line p-3" data-testid={`persona-bible-proposal-${proposal.id}`}>
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={proposal.layer === 'core' ? 'warning' : 'muted'}>{t(LAYER_LABELS[proposal.layer])}</Badge>
        <span className="text-xs text-muted-text">{t('personaBible.proposalTest', { hypothesis: test.hypothesis })}</span>
      </div>
      <p className="mt-1 text-xs text-muted-text">
        {t('personaBible.proposalTestResult', {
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
              {t('personaBible.proposalBefore')} <FieldValue value={field.before} />
            </dd>
            <dd className="text-ink">
              {t('personaBible.proposalAfter')} <FieldValue value={field.after} />
            </dd>
          </div>
        ))}
      </dl>
      {controls}
    </li>
  );
}

function TestItem({ test, controls }: { test: ExperimentTest; controls: React.ReactNode }) {
  const { t } = useI18n();
  return (
    <li className="rounded-xl border border-line p-3" data-testid={`persona-test-awaiting-${test.id}`}>
      <p className="text-sm font-semibold text-ink">{test.hypothesis}</p>
      <p className="mt-1 text-xs text-muted-text">
        {t('personaBible.testVariants', { a: test.variantA.name, b: test.variantB.name, count: String(test.targetPerVariant) })}
      </p>
      {controls}
    </li>
  );
}

function useDecisionState() {
  const [confirming, setConfirming] = useState<OwnerDecision | null>(null);
  const [failed, setFailed] = useState(false);
  return { confirming, setConfirming, failed, setFailed };
}

export function PersonaBibleProposals({ personaId, draftDirty }: { personaId: string; draftDirty: boolean }) {
  const { t } = useI18n();
  const proposals = usePersonaBibleProposalsQuery(personaId);
  const tests = usePersonaTestsAwaitingQuery(personaId);
  const decideProposal = useDecideProposalMutation(personaId);
  const decideTest = useDecideTestMutation(personaId);
  const proposalState = useDecisionState();
  const testState = useDecisionState();

  const run = (mutation: typeof decideProposal | typeof decideTest, state: ReturnType<typeof useDecisionState>, decision: OwnerDecision) => {
    state.setConfirming(null);
    state.setFailed(false);
    mutation.mutate(decision, { onError: () => state.setFailed(true) });
  };

  return (
    <div className="space-y-4 border-t border-line pt-4" data-testid="persona-bible-proposals">
      <div className="space-y-3">
        <div>
          <h3 className="text-sm font-semibold text-ink">{t('personaBible.proposalsTitle')}</h3>
          <p className="text-xs text-muted-text">{t('personaBible.proposalsNote')}</p>
        </div>
        {proposals.isPending ? <p className="text-sm text-muted-text">{t('personaBible.proposalsLoading')}</p> : null}
        {proposals.isError ? <InlineFieldError message={t('personaBible.proposalsLoadError')} /> : null}
        {proposals.data !== undefined && proposals.data.length === 0 ? (
          <p className="text-sm text-muted-text" data-testid="persona-bible-proposals-empty">{t('personaBible.proposalsEmpty')}</p>
        ) : null}
        {draftDirty && proposals.data !== undefined && proposals.data.length > 0 ? (
          <p className="text-xs text-muted-text" data-testid="persona-bible-proposals-dirty">{t('personaBible.proposalDirtyHint')}</p>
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
                    testId={`persona-bible-proposal-${proposal.id}`}
                    confirming={proposalState.confirming}
                    busy={decideProposal.isPending || draftDirty}
                    confirmKeys={{ approve: 'personaBible.proposalConfirmApprove', reject: 'personaBible.proposalConfirmReject' }}
                    onAsk={proposalState.setConfirming}
                    onConfirm={(decision) => run(decideProposal, proposalState, decision)}
                  />
                }
              />
            ))}
          </ol>
        ) : null}
        {proposalState.failed ? <InlineFieldError message={t('personaBible.decisionError')} /> : null}
      </div>
      {tests.data !== undefined && tests.data.length > 0 ? (
        <div className="space-y-3" data-testid="persona-tests-awaiting">
          <div>
            <h3 className="text-sm font-semibold text-ink">{t('personaBible.testsAwaitingTitle')}</h3>
            <p className="text-xs text-muted-text">{t('personaBible.testsAwaitingNote')}</p>
          </div>
          <ol className="space-y-2">
            {tests.data.map((test) => (
              <TestItem
                key={test.id}
                test={test}
                controls={
                  <DecisionControls
                    id={test.id}
                    testId={`persona-test-awaiting-${test.id}`}
                    confirming={testState.confirming}
                    busy={decideTest.isPending}
                    confirmKeys={{ approve: 'personaBible.testConfirmApprove', reject: 'personaBible.testConfirmReject' }}
                    onAsk={testState.setConfirming}
                    onConfirm={(decision) => run(decideTest, testState, decision)}
                  />
                }
              />
            ))}
          </ol>
        </div>
      ) : null}
      {tests.isError ? <InlineFieldError message={t('personaBible.testsAwaitingLoadError')} /> : null}
      {testState.failed ? <InlineFieldError message={t('personaBible.decisionError')} /> : null}
    </div>
  );
}
