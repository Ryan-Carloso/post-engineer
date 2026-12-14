'use client';

import { useState } from 'react';
import { Check, Clock, Link2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/provider';
import type { PipelineGateItem } from '@/lib/pipeline-item-view';
import { gatePayloadView, type GateDecisionInput } from '@/lib/pipeline-gate';

export interface GateDecisionFeedback {
  decision: 'approve' | 'reject';
  comment: string | null;
  nodeId: string;
  loopCount: number;
}

function GateWaiting({ item }: { item: PipelineGateItem }) {
  const { t, locale } = useI18n();
  const date = new Date(item.createdAt);
  const when = Number.isNaN(date.getTime()) ? null : date.toLocaleDateString(locale);
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-[#a3a3a3]">
      <span
        data-testid="gate-node"
        className="rounded-full border border-[#333333] bg-[#1a1a1a] px-2.5 py-1 font-semibold text-[#f5f5f5]"
      >
        {item.nodeLabel ?? t('posts.gateNodeFallback')}
      </span>
      {when !== null && <span>{t('posts.gateWaiting', { date: when })}</span>}
      {item.overdue && (
        <span
          data-testid="gate-overdue"
          className="inline-flex items-center gap-1 rounded-full bg-[#f87171]/15 px-2.5 py-1 font-semibold text-[#f87171]"
        >
          <Clock className="size-3" aria-hidden="true" />
          {t('posts.gateOverdue')}
        </span>
      )}
    </div>
  );
}

function safeExternalUrl(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
}

function GatePayload({ output }: { output: unknown }) {
  const payload = gatePayloadView(output);
  const links = [...payload.links, ...payload.media]
    .map(safeExternalUrl)
    .filter((link): link is string => link !== null);
  if (payload.text === null && links.length === 0) return null;
  return (
    <div className="space-y-2">
      {payload.text !== null && (
        <p
          data-testid="gate-payload-text"
          className="text-lg leading-snug font-semibold whitespace-pre-wrap text-[#f5f5f5] sm:text-xl"
        >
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
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#8cb4ff] underline underline-offset-2"
              >
                <Link2 className="size-3" aria-hidden="true" />
                {link}
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function GateStatus({ feedback }: { feedback: GateDecisionFeedback }) {
  const { t } = useI18n();
  const approved = feedback.decision === 'approve';
  const comment = feedback.comment !== null && feedback.comment.length > 0 ? feedback.comment : null;
  let label = t('posts.gateRejected');
  if (approved) {
    label = t('posts.gateApproved');
  } else if (comment !== null) {
    label = t('posts.gateRejectedWithComment', { comment });
  }
  return (
    <p
      role="status"
      data-testid="gate-decision-status"
      data-decision={feedback.decision}
      className={`inline-flex items-start gap-2 text-sm font-semibold ${approved ? 'text-[#22c55e]' : 'text-[#f87171]'}`}
    >
      {approved ? <Check className="mt-0.5 size-4 shrink-0" aria-hidden="true" /> : <X className="mt-0.5 size-4 shrink-0" aria-hidden="true" />}
      <span>{label}</span>
    </p>
  );
}

function GateDecision({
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
          className="w-full rounded-xl border border-[#333333] bg-[#171717] px-3 py-2 text-sm text-[#f5f5f5] placeholder:text-[#737373]"
        />
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            data-testid="gate-confirm-reject"
            disabled={busy || comment.trim().length === 0}
            className="min-h-11 rounded-full bg-[#f87171] px-5 font-semibold text-[#0b0b0b] hover:bg-[#ef4444]"
            onClick={() => onDecide({ itemId: item.id, nodeId: item.nodeId, decision: 'reject', comment: comment.trim() })}
          >
            <X className="size-4" aria-hidden="true" />
            {t('posts.gateConfirmReject')}
          </Button>
          <Button
            type="button"
            variant="outline"
            data-testid="gate-cancel"
            className="min-h-11 rounded-full border-[#333333] bg-[#262626] px-5 font-semibold text-[#f5f5f5] hover:bg-[#333333] hover:text-[#f5f5f5]"
            onClick={() => setRejecting(false)}
          >
            {t('posts.gateCancel')}
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap gap-2">
      <Button
        type="button"
        data-testid="gate-approve"
        disabled={busy}
        className="min-h-11 rounded-full bg-[#22c55e] px-5 font-semibold text-[#0b0b0b] hover:bg-[#16a34a]"
        onClick={() => onDecide({ itemId: item.id, nodeId: item.nodeId, decision: 'approve' })}
      >
        <Check className="size-4" aria-hidden="true" />
        {t('posts.gateApprove')}
      </Button>
      <Button
        type="button"
        data-testid="gate-reject"
        disabled={busy}
        className="min-h-11 rounded-full bg-[#262626] px-5 font-semibold text-[#f5f5f5] hover:bg-[#333333]"
        onClick={() => setRejecting(true)}
      >
        <X className="size-4" aria-hidden="true" />
        {t('posts.gateReject')}
      </Button>
    </div>
  );
}

const CARD_BORDER: Record<'pending' | 'approve' | 'reject', string> = {
  pending: 'border-[#262626]',
  approve: 'border-[#22c55e]',
  reject: 'border-[#f87171]',
};

export function GateItemCard({
  item,
  personaName,
  feedback,
  onDecide,
  busy,
}: {
  item: PipelineGateItem;
  personaName: string;
  feedback: GateDecisionFeedback | null;
  onDecide: (input: GateDecisionInput) => void;
  busy: boolean;
}) {
  const decision = feedback === null ? 'pending' : feedback.decision;
  return (
    <li
      data-testid="gate-item"
      data-decision={decision}
      className={`space-y-3 rounded-2xl border bg-[#0f0f0f] p-5 ${CARD_BORDER[decision]}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-semibold tracking-[0.08em] text-[#a3a3a3] uppercase">{personaName}</p>
        <GateWaiting item={item} />
      </div>
      <GatePayload output={item.output} />
      {feedback === null ? (
        <GateDecision item={item} onDecide={onDecide} busy={busy} />
      ) : (
        <GateStatus feedback={feedback} />
      )}
    </li>
  );
}
