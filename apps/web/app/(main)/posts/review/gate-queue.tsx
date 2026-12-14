'use client';

import { useI18n } from '@/lib/i18n/provider';
import type { PipelineGateItem } from '@/lib/pipeline-item-view';

const GATE_DOT = 'bg-[#fbbf24]';

interface GateQueueEntry {
  key: string;
  label: string;
  count: number;
}

function entryKey(item: PipelineGateItem): string {
  return `${item.personaId}:${item.pipelineId}:${item.nodeId}`;
}

function queueEntries(items: PipelineGateItem[], fallbackLabel: string): GateQueueEntry[] {
  const entries = new Map<string, GateQueueEntry>();
  for (const item of items) {
    const key = entryKey(item);
    const entry = entries.get(key);
    if (entry === undefined) {
      entries.set(key, { key, label: item.nodeLabel ?? fallbackLabel, count: 1 });
    } else {
      entry.count += 1;
    }
  }
  return [...entries.values()].sort((left, right) => right.count - left.count || left.label.localeCompare(right.label));
}

export function GateQueue({ items, fallbackLabel }: { items: PipelineGateItem[]; fallbackLabel: string }) {
  const { t } = useI18n();
  const entries = queueEntries(items, fallbackLabel);
  if (entries.length === 0) return null;
  return (
    <aside
      data-testid="gate-queue"
      aria-labelledby="gate-queue-title"
      className="h-fit rounded-2xl border border-[#262626] bg-[#0f0f0f] p-5"
    >
      <h3 id="gate-queue-title" className="text-lg font-semibold text-[#f5f5f5]">
        {t('posts.gateQueueTitle')}
      </h3>
      <ul className="mt-4 space-y-3">
        {entries.map((entry) => (
          <li key={entry.key} data-testid="gate-queue-row" className="flex items-center gap-3 text-sm text-[#f5f5f5]">
            <span aria-hidden="true" className={`size-2.5 shrink-0 rounded-full ${GATE_DOT}`} />
            <span className="min-w-0 flex-1 truncate">{entry.label}</span>
            <span data-testid="gate-queue-count" className="font-semibold tabular-nums">
              {entry.count}
            </span>
          </li>
        ))}
      </ul>
      <div className="mt-6 space-y-4 text-sm leading-relaxed text-[#737373]">
        <p>{t('posts.gateQueueHintAgent')}</p>
        <p>{t('posts.gateQueueHintMulti')}</p>
      </div>
    </aside>
  );
}
