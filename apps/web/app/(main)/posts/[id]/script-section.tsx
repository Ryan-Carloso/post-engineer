'use client';

import Link from 'next/link';
import type { TranslationKey } from '@/lib/i18n';
import type { PostScriptFacts } from '@/lib/slot-detail';
import { useI18n } from '@/lib/i18n/provider';
import { Badge } from '@/components/ui/badge';
import { RailSection } from '@/components/ui/detail-page';

function scriptStatusKey(status: string): TranslationKey | null {
  if (status === 'used') return 'posts.scriptStatusUsed';
  if (status === 'in_production') return 'posts.scriptStatusInProduction';
  if (status === 'ready') return 'posts.scriptStatusReady';
  if (status === 'discarded') return 'posts.scriptStatusDiscarded';
  return null;
}

export function ScriptSection({ script }: { script: PostScriptFacts | null }): React.JSX.Element | null {
  const { t } = useI18n();
  if (script === null) return null;
  const key = scriptStatusKey(script.status);
  const statusLabel = key === null ? script.status : t(key);
  return (
    <RailSection
      label={t('posts.scriptTitle')}
      actions={<Badge variant="outline">{statusLabel}</Badge>}
    >
      <p className="text-sm font-medium text-ink">{script.title}</p>
      <p className="mt-1 text-sm leading-relaxed text-muted-text">{script.hook}</p>
      <Link href="/posts/scripts" className="mt-1 inline-flex min-h-8 items-center text-sm font-medium text-ink underline-offset-4 hover:underline">
        {t('posts.scriptView')}
      </Link>
    </RailSection>
  );
}
