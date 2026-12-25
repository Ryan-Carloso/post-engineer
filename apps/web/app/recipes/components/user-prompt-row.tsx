'use client';

import Link from 'next/link';
import { useI18n } from '@/lib/i18n/provider';
import { CopyIcon } from '@/components/motion/copy-icon';
import { HoldButton } from '@/components/motion/hold-button';
import { Button } from '@/components/ui/button';
import { SectionCaption } from '@/components/ui/section-header';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { legacyPromptKind } from '@/lib/contracts/prompts';
import type { PromptSummary } from '@/lib/user-prompts-types';
import { PROMPT_KIND_LABEL_KEYS } from './user-prompt-form';
import { PromptRowMenu } from './prompt-row-menu';
import { PromptSourceBadge } from './prompt-source-badge';

export interface UserPromptRowProps {
  prompt: PromptSummary;
  busy: boolean;
  copied: boolean;
  onCopy: () => void;
  onEdit?: () => void;
  onToggleVisibility?: () => void;
  onDelete?: () => void;
  leaving?: boolean;
}

export default function UserPromptRow({
  prompt,
  busy,
  copied,
  onCopy,
  onEdit,
  onToggleVisibility,
  onDelete,
  leaving = false,
}: UserPromptRowProps): React.ReactElement {
  const { t } = useI18n();
  const isPublic = prompt.visibility === 'public';

  return (
    <Card as="li" padding="sm"
      data-testid={`user-prompt-${prompt.slug}`}
      inert={leaving}
      className="relative flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="min-w-0 flex-1">
        <div className={cn('flex min-w-0 items-center gap-2', onToggleVisibility !== undefined && 'pr-12 sm:pr-0')}>
          <h3 className="min-w-0 truncate text-base font-semibold text-ink">
            <Link
              href={`/recipes/${encodeURIComponent(prompt.slug)}`}
              data-testid={`user-prompt-link-${prompt.slug}`}
              className="hover:text-brand hover:underline"
            >
              {prompt.title}
            </Link>
          </h3>
          <PromptSourceBadge slug={prompt.slug} source={prompt.source} verified={prompt.verified} isPublic={isPublic} withTestId />
        </div>
        <SectionCaption data-testid={`user-prompt-kind-${prompt.slug}`}>
          {t(PROMPT_KIND_LABEL_KEYS[legacyPromptKind(prompt.kind)])}
        </SectionCaption>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-1">
        <Button type="button" variant="outline" size="sm" onClick={onCopy} disabled={busy}>
          <CopyIcon copied={copied} />
          {copied ? t('userPrompts.copied') : t('userPrompts.copy')}
        </Button>
        {onEdit === undefined ? null : (
          <Button type="button" variant="ghost" size="sm" onClick={onEdit} disabled={busy}>
            {t('userPrompts.edit')}
          </Button>
        )}
        {onDelete === undefined ? null : (
          <HoldButton size="sm" onHold={onDelete} confirmMessage={t('userPrompts.deleteConfirm')} disabled={busy} className="text-destructive hover:text-destructive">
            {t('userPrompts.delete')}
          </HoldButton>
        )}
        {onToggleVisibility === undefined ? null : (
          <div className="absolute top-3 right-3 sm:static">
            <PromptRowMenu slug={prompt.slug} title={prompt.title} isPublic={isPublic} busy={busy} onToggleVisibility={onToggleVisibility} />
          </div>
        )}
      </div>
    </Card>
  );
}
