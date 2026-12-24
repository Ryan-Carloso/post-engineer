'use client';

import Link from 'next/link';
import { useI18n } from '@/lib/i18n/provider';
import { Button } from '@/components/ui/button';
import { SectionCaption } from '@/components/ui/section-header';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { legacyPromptKind } from '@/lib/contracts/prompts';
import type { PromptSummary } from '@/lib/user-prompts-types';
import { PROMPT_KIND_LABEL_KEYS } from './user-prompt-form';
import { PromptSourceBadge } from './prompt-source-badge';

const ACTION_CLASS =
  'rounded-lg border border-line bg-card px-3 py-1.5 text-xs font-semibold text-ink transition-colors hover:border-ink disabled:opacity-50';

export interface UserPromptRowProps {
  prompt: PromptSummary;
  busy: boolean;
  copied: boolean;
  onCopy: () => void;
  onEdit?: () => void;
  onToggleVisibility?: () => void;
  onDelete?: () => void;
}

export default function UserPromptRow({
  prompt,
  busy,
  copied,
  onCopy,
  onEdit,
  onToggleVisibility,
  onDelete,
}: UserPromptRowProps): React.ReactElement {
  const { t } = useI18n();
  const isPublic = prompt.visibility === 'public';

  return (
    <Card as="li" padding="sm"
      data-testid={`user-prompt-${prompt.slug}`}
      className="flex flex-col gap-3"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="truncate text-base font-bold tracking-tight text-ink">
            <Link
              href={`/recipes/${encodeURIComponent(prompt.slug)}`}
              data-testid={`user-prompt-link-${prompt.slug}`}
              className="hover:text-brand hover:underline"
            >
              {prompt.title}
            </Link>
          </h3>
          <code className="block font-mono text-xs text-muted-text">{prompt.slug}</code>
          <SectionCaption data-testid={`user-prompt-kind-${prompt.slug}`}>
            {t('userPrompts.kindLabel')}: {t(PROMPT_KIND_LABEL_KEYS[legacyPromptKind(prompt.kind)])}
          </SectionCaption>
        </div>
        <PromptSourceBadge slug={prompt.slug} source={prompt.source} verified={prompt.verified} isPublic={isPublic} withTestId />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button asChild variant="outline" className={ACTION_CLASS}>
          <Link href={`/recipes/${encodeURIComponent(prompt.slug)}`} data-testid={`user-prompt-details-${prompt.slug}`}>
            {t('userPrompts.viewDetails')}
          </Link>
        </Button>
        <Button type="button" variant="outline" onClick={onCopy} disabled={busy} className={ACTION_CLASS}>
          {copied ? t('userPrompts.copied') : t('userPrompts.copy')}
        </Button>
        {onEdit === undefined ? null : (
          <Button type="button" variant="outline" onClick={onEdit} disabled={busy} className={ACTION_CLASS}>
            {t('userPrompts.edit')}
          </Button>
        )}
        {onToggleVisibility === undefined ? null : (
          <Button type="button" variant="outline" onClick={onToggleVisibility} disabled={busy} className={ACTION_CLASS}>
            {t(isPublic ? 'userPrompts.makePrivate' : 'userPrompts.makePublic')}
          </Button>
        )}
        {onDelete === undefined ? null : (
          <Button type="button" variant="outline" onClick={onDelete} disabled={busy} className={cn(ACTION_CLASS, 'text-destructive')}>
            {t('userPrompts.delete')}
          </Button>
        )}
      </div>
    </Card>
  );
}
