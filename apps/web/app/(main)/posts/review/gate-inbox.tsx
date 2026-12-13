'use client';

import { useState } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { AlertCircle, Check, Clock, Inbox, Link2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/provider';
import type { PipelineGateItem } from '@/lib/pipeline-item-view';
import {
  gatePayloadView,
  usePipelineGateDecision,
  usePipelineGateQuery,
  type GateDecisionInput,
} from '@/lib/pipeline-gate';

export function GateWaiting({ item }: { item: PipelineGateItem }) {
  const { t, locale } = useI18n();
  const date = new Date(item.createdAt);
  const when = Number.isNaN(date.getTime()) ? null : date.toLocaleDateString(locale);
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      <span data-testid="gate-node" className="rounded-full bg-event-yellow/20 px-2 py-0.5 font-semibold text-ink">
        {item.nodeLabel ?? t('posts.gateNodeFallback')}
      </span>
      {when !== null && <span>{t('posts.gateWaiting', { date: when })}</span>}
      {item.overdue && (
        <span
          data-testid="gate-overdue"
          className="inline-flex items-center gap-1 rounded-full bg-destructive-soft px-2 py-0.5 font-semibold text-destructive"
        >
          <Clock className="size-3" aria-hidden />
          {t('posts.gateOverdue')}
        </span>
      )}
    </div>
  );
}

export function GatePayload({ output }: { output: unknown }) {
  const payload = gatePayloadView(output);
  const links = [...payload.links, ...payload.media];
  if (payload.text === null && links.length === 0) return null;
  return (
    <div className="space-y-2">
      {payload.text !== null && (
        <p data-testid="gate-payload-text" className="text-sm whitespace-pre-wrap text-ink">
          {payload.text}
        </p>
      )}
      {links.length > 0 && (
        <ul className="space-y-1">
          {links.map((link) => (
            <li key={link}>
              <a
                href={link}
                target="_blank"
                rel="noreferrer"
                data-testid="gate-payload-link"
                className="inline-flex items-center gap-1 text-xs font-semibold text-primary underline"
              >
                <Link2 className="size-3" aria-hidden />
                {link}
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function GateDecision({
  item,
  onDecide,
  busy,
}: {
  item: PipelineGateItem;
  onDecide: (input: GateDecisionInput) => void;
  busy: boolean;
}) {
  const { t } = useI18n();
  const [rejecting, setRejecting] = useState(false);
  const [comment, setComment] = useState('');
  if (rejecting) {
    return (
      <div className="space-y-2">
        <textarea
          data-testid="gate-comment"
          value={comment}
          onChange={(event) => setComment(event.target.value)}
          placeholder={t('posts.gateComment')}
          aria-label={t('posts.gateComment')}
          rows={2}
          maxLength={1000}
          className="w-full rounded-xl border border-line bg-card px-3 py-2 text-sm text-ink"
        />
        <div className="flex gap-2">
          <Button
            type="button"
            size="sm"
            data-testid="gate-confirm-reject"
            disabled={busy}
            className="bg-destructive text-white hover:bg-destructive/90"
            onClick={() => onDecide({ itemId: item.id, decision: 'reject', comment })}
          >
            <X className="size-4" aria-hidden />
            {t('posts.gateConfirmReject')}
          </Button>
          <Button type="button" size="sm" variant="outline" data-testid="gate-cancel" onClick={() => setRejecting(false)}>
            {t('posts.gateCancel')}
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="flex gap-2">
      <Button
        type="button"
        size="sm"
        variant="outline"
        data-testid="gate-reject"
        disabled={busy}
        className="border-destructive/40 text-destructive hover:bg-destructive-soft hover:text-destructive"
        onClick={() => setRejecting(true)}
      >
        <X className="size-4" aria-hidden />
        {t('posts.gateReject')}
      </Button>
      <Button
        type="button"
        size="sm"
        data-testid="gate-approve"
        disabled={busy}
        className="bg-success text-white hover:bg-success/90"
        onClick={() => onDecide({ itemId: item.id, decision: 'approve' })}
      >
        <Check className="size-4" aria-hidden />
        {t('posts.gateApprove')}
      </Button>
    </div>
  );
}

export function GateRow({
  item,
  personaName,
  onDecide,
  busy,
}: {
  item: PipelineGateItem;
  personaName: string;
  onDecide: (input: GateDecisionInput) => void;
  busy: boolean;
}) {
  return (
    <li data-testid="gate-item" className="space-y-3 rounded-2xl border border-line bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold text-ink">{personaName}</p>
        <GateWaiting item={item} />
      </div>
      <GatePayload output={item.output} />
      <GateDecision item={item} onDecide={onDecide} busy={busy} />
    </li>
  );
}

export function GateItems({
  items,
  personaNameById,
  personaFallback,
  onDecide,
  busy,
}: {
  items: PipelineGateItem[];
  personaNameById: Map<string, string>;
  personaFallback: string;
  onDecide: (input: GateDecisionInput) => void;
  busy: boolean;
}) {
  const { t } = useI18n();
  if (items.length === 0) {
    return (
      <p data-testid="gate-empty" className="inline-flex items-center gap-2 text-sm text-muted-foreground">
        <Inbox className="size-4" aria-hidden />
        {t('posts.gateEmpty')}
      </p>
    );
  }
  return (
    <ul className="space-y-3">
      {items.map((item) => (
        <GateRow
          key={item.id}
          item={item}
          personaName={personaNameById.get(item.personaId) ?? personaFallback}
          onDecide={onDecide}
          busy={busy}
        />
      ))}
    </ul>
  );
}

function GateFailure({ onRetry }: { onRetry: () => void }) {
  const { t } = useI18n();
  return (
    <div data-testid="gate-load-error" className="space-y-2 rounded-2xl border border-line bg-card p-4">
      <p className="inline-flex items-center gap-2 text-sm text-destructive">
        <AlertCircle className="size-4" aria-hidden />
        {t('posts.gateLoadError')}
      </p>
      <Button type="button" size="sm" variant="outline" data-testid="gate-retry" onClick={onRetry}>
        {t('posts.gateRetry')}
      </Button>
    </div>
  );
}

function GateBody({
  gate,
  itemsProps,
}: {
  gate: UseQueryResult<PipelineGateItem[], Error>;
  itemsProps: Parameters<typeof GateItems>[0];
}) {
  if (gate.isLoading) {
    return (
      <div aria-busy="true" data-testid="gate-loading" className="space-y-2">
        <div className="skeleton-shimmer h-20 w-full rounded-2xl" />
        <div className="skeleton-shimmer h-20 w-full rounded-2xl" />
      </div>
    );
  }
  if (gate.isError) return <GateFailure onRetry={() => void gate.refetch()} />;
  const items = gate.data === undefined ? itemsProps.items : gate.data;
  return <GateItems {...itemsProps} items={items} />;
}

export function GateInbox({
  personaNameById,
  personaFallback,
}: {
  personaNameById: Map<string, string>;
  personaFallback: string;
}) {
  const { t } = useI18n();
  const gate = usePipelineGateQuery();
  const decision = usePipelineGateDecision();
  const busy = decision.isPending;
  const onDecide = (input: GateDecisionInput) => {
    decision.mutate(input);
  };

  return (
    <section data-testid="gate-inbox" className="mt-10">
      <header className="mb-3">
        <h2 className="text-lg font-semibold text-ink">{t('posts.gateTitle')}</h2>
        <p className="text-sm text-muted-foreground">{t('posts.gateSubtitle')}</p>
      </header>
      {decision.isError && (
        <p role="alert" data-testid="gate-error" className="mb-3 rounded-lg bg-destructive-soft px-3 py-2 text-sm text-destructive">
          {t('posts.gateError')}
        </p>
      )}
      <GateBody
        gate={gate}
        itemsProps={{ items: [], personaNameById, personaFallback, onDecide, busy }}
      />
    </section>
  );
}
