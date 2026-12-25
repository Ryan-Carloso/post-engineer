'use client';

import { useI18n } from '@/lib/i18n/provider';
import type { TranslationKey } from '@/lib/i18n';
import type { PersonaMemory, PersonaMemoryKind } from '@/lib/contracts/persona-memory';
import { Badge } from '@/components/ui/badge';
import { HoldButton } from '@/components/motion/hold-button';
import { SwipeRow } from '@/components/motion/swipe-row';

export const MEMORY_KIND_LABELS: Record<PersonaMemoryKind, TranslationKey> = {
  learning: 'personaMemory.kindLearning',
  decision: 'personaMemory.kindDecision',
  note: 'personaMemory.kindNote',
};

const MEMORY_KIND_BADGE_VARIANTS: Record<PersonaMemoryKind, 'success' | 'accent' | 'muted'> = {
  learning: 'success',
  decision: 'accent',
  note: 'muted',
};

interface PersonaMemoryItemProps {
  memory: PersonaMemory;
  busy: boolean;
  leaving: boolean;
  onPin: () => void;
  onDelete: () => void;
}

export function PersonaMemoryItem({ memory, busy, leaving, onPin, onDelete }: PersonaMemoryItemProps) {
  const { t, locale } = useI18n();
  const date = new Date(memory.createdAt).toLocaleDateString(locale === 'pt' ? 'pt-BR' : 'en-US');
  return (
    <li inert={leaving} data-testid={`persona-memory-item-${memory.id}`}>
      <SwipeRow
        actionsLabel={t('personaMemory.showActions')}
        actions={
          <>
            <button
              type="button"
              onClick={onPin}
              disabled={busy}
              data-testid={`persona-memory-pin-${memory.id}`}
              className="text-xs font-semibold text-accent underline-offset-2 hover:underline"
            >
              {t(memory.pinned ? 'personaMemory.unpin' : 'personaMemory.pin')}
            </button>
            <HoldButton
              onHold={onDelete}
              confirmMessage={t('personaMemory.deleteConfirm')}
              disabled={busy}
              data-testid={`persona-memory-delete-${memory.id}`}
              className="h-auto px-2 text-xs font-semibold text-destructive hover:bg-destructive-soft hover:text-destructive"
            >
              {t('personaMemory.delete')}
            </HoldButton>
          </>
        }
      >
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={MEMORY_KIND_BADGE_VARIANTS[memory.kind]}>{t(MEMORY_KIND_LABELS[memory.kind])}</Badge>
          {memory.pinned ? <span className="text-xs font-semibold text-accent">{t('personaMemory.pinned')}</span> : null}
          <span className="text-xs text-muted-text">{t('personaMemory.meta', { source: memory.source, date })}</span>
        </div>
        <p className="mt-2 text-sm leading-5 whitespace-pre-line text-ink">{memory.content}</p>
      </SwipeRow>
    </li>
  );
}
