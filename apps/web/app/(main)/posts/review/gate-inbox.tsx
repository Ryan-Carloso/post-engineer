'use client';

import { useState } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { AlertCircle, Inbox } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useMounted } from '@/hooks/use-mounted';
import { useI18n } from '@/lib/i18n/provider';
import type { PipelineGateItem } from '@/lib/pipeline-item-view';
import { usePipelineGateDecision, usePipelineGateQuery, type GateDecisionInput } from '@/lib/pipeline-gate';
import { GateItemCard, type GateDecisionFeedback } from './gate-item-card';
import { GateQueue } from './gate-queue';

function nodeNames(items: PipelineGateItem[]): string[] {
  const names = new Set<string>();
  for (const item of items) {
    if (item.nodeLabel !== null) names.add(item.nodeLabel);
  }
  return [...names];
}

function feedbackFor(
  feedbackByItem: Partial<Record<string, GateDecisionFeedback>>,
  item: PipelineGateItem,
): GateDecisionFeedback | null {
  const feedback = feedbackByItem[item.id];
  if (feedback === undefined) return null;
  if (feedback.nodeId !== item.nodeId || feedback.loopCount !== item.loopCount) return null;
  return feedback;
}

function GateItems({
  items,
  personaNameById,
  personaFallback,
  feedbackByItem,
  onDecide,
  busyItemId,
}: {
  items: PipelineGateItem[];
  personaNameById: Map<string, string>;
  personaFallback: string;
  feedbackByItem: Partial<Record<string, GateDecisionFeedback>>;
  onDecide: (input: GateDecisionInput) => void;
  busyItemId: string | null;
}) {
  const { t } = useI18n();
  if (items.length === 0) {
    return (
      <p data-testid="gate-empty" className="inline-flex items-center gap-2 text-sm text-[#a3a3a3]">
        <Inbox className="size-4" aria-hidden="true" />
        {t('posts.gateEmpty')}
      </p>
    );
  }
  return (
    <ul className="space-y-4">
      {items.map((item) => (
        <GateItemCard
          key={item.id}
          item={item}
          personaName={personaNameById.get(item.personaId) ?? personaFallback}
          feedback={feedbackFor(feedbackByItem, item)}
          onDecide={onDecide}
          busy={busyItemId === item.id}
        />
      ))}
    </ul>
  );
}

function GateFailure({ onRetry }: { onRetry: () => void }) {
  const { t } = useI18n();
  return (
    <div data-testid="gate-load-error" className="space-y-2 rounded-2xl border border-[#262626] bg-[#0f0f0f] p-5">
      <p className="inline-flex items-center gap-2 text-sm text-[#f87171]">
        <AlertCircle className="size-4" aria-hidden="true" />
        {t('posts.gateLoadError')}
      </p>
      <Button
        type="button"
        variant="outline"
        data-testid="gate-retry"
        className="min-h-11 rounded-full border-[#333333] bg-[#262626] px-5 font-semibold text-[#f5f5f5] hover:bg-[#333333] hover:text-[#f5f5f5]"
        onClick={onRetry}
      >
        {t('posts.gateRetry')}
      </Button>
    </div>
  );
}

function GateSkeleton() {
  return (
    <div aria-busy="true" data-testid="gate-loading" className="space-y-2">
      <div className="skeleton-shimmer h-28 w-full rounded-2xl" />
      <div className="skeleton-shimmer h-28 w-full rounded-2xl" />
    </div>
  );
}

function GateBody({
  gate,
  personaNameById,
  personaFallback,
  feedbackByItem,
  onDecide,
  busyItemId,
}: {
  gate: UseQueryResult<PipelineGateItem[], Error>;
  personaNameById: Map<string, string>;
  personaFallback: string;
  feedbackByItem: Partial<Record<string, GateDecisionFeedback>>;
  onDecide: (input: GateDecisionInput) => void;
  busyItemId: string | null;
}) {
  if (gate.isError) return <GateFailure onRetry={() => void gate.refetch()} />;
  if (gate.data === undefined) return <GateSkeleton />;
  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <GateItems
        items={gate.data}
        personaNameById={personaNameById}
        personaFallback={personaFallback}
        feedbackByItem={feedbackByItem}
        onDecide={onDecide}
        busyItemId={busyItemId}
      />
      <GateQueue items={gate.data} />
    </div>
  );
}

export function GateInbox({
  personaNameById,
  personaFallback,
}: {
  personaNameById: Map<string, string>;
  personaFallback: string;
}) {
  const { t } = useI18n();
  const mounted = useMounted();
  const gate = usePipelineGateQuery();
  const decision = usePipelineGateDecision();
  const [feedbackByItem, setFeedbackByItem] = useState<Partial<Record<string, GateDecisionFeedback>>>({});
  const busyItemId = decision.isPending ? decision.variables.itemId : null;
  const items = gate.data;
  const onDecide = (input: GateDecisionInput) => {
    const loopCount = items?.find((entry) => entry.id === input.itemId)?.loopCount ?? 0;
    decision.mutate(input, {
      onSuccess: () => {
        setFeedbackByItem((current) => ({
          ...current,
          [input.itemId]: {
            decision: input.decision,
            comment: input.comment ?? null,
            nodeId: input.nodeId,
            loopCount,
          },
        }));
      },
    });
  };
  const names = items === undefined ? [] : nodeNames(items);

  return (
    <section
      data-testid="gate-inbox"
      aria-labelledby="gate-inbox-title"
      className="mt-10 rounded-2xl border border-[#262626] bg-[#0b0b0b] p-5 sm:p-6"
    >
      <header className="mb-5">
        <h2 id="gate-inbox-title" data-testid="gate-title" className="text-2xl font-semibold text-[#f5f5f5]">
          {t('posts.gateTitle')}
          {mounted && names.length > 0 && <span className="text-[#a3a3a3]"> — {names.join(' · ')}</span>}
        </h2>
        {mounted && items !== undefined && (
          <p data-testid="gate-count" className="mt-1 text-sm text-[#a3a3a3]">
            {t('posts.gateItemsCount', { count: items.length })}
          </p>
        )}
      </header>
      {decision.isError && (
        <p role="alert" data-testid="gate-error" className="mb-4 rounded-xl bg-[#f87171]/15 px-3 py-2 text-sm text-[#f87171]">
          {t('posts.gateError')}
        </p>
      )}
      {mounted ? (
        <GateBody
          gate={gate}
          personaNameById={personaNameById}
          personaFallback={personaFallback}
          feedbackByItem={feedbackByItem}
          onDecide={onDecide}
          busyItemId={busyItemId}
        />
      ) : (
        <GateSkeleton />
      )}
    </section>
  );
}
