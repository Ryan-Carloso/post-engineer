'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { DetailSection } from './detail-section';

const COLLAPSED_LINES = 8;
const CHARS_PER_LINE = 80;

function isLong(text: string): boolean {
  const lines = text.split('\n').reduce((total, line) => total + Math.max(1, Math.ceil(line.length / CHARS_PER_LINE)), 0);
  return lines > COLLAPSED_LINES;
}

export const DescriptionSection = ({ description }: { description: string | null }) => {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const text = description?.trim() ? description : null;
  const long = text !== null && isLong(text);

  return (
    <DetailSection label={t('posts.descriptionLabel')}>
      <p
        className={cn(
          'text-sm leading-relaxed wrap-break-word whitespace-pre-wrap',
          text === null ? 'text-muted-text' : 'text-ink-soft',
          long && !expanded && 'line-clamp-6',
        )}
      >
        {text ?? t('posts.descriptionNone')}
      </p>
      {long && (
        <Button
          type="button"
          variant="ghost"
          aria-expanded={expanded}
          onClick={() => setExpanded((current) => !current)}
          className="mt-1 -ml-2 h-8 min-h-0 px-2 text-ink"
        >
          {t(expanded ? 'posts.showLess' : 'posts.showMore')}
        </Button>
      )}
    </DetailSection>
  );
};
