'use client';

import Link from 'next/link';
import type { PostScriptFacts } from '@/lib/slot-detail';
import { useI18n } from '@/lib/i18n/provider';
import { Badge } from '@/components/ui/badge';
import { DetailSection } from './detail-section';

export function ScriptSection({ script }: { script: PostScriptFacts | null }): React.JSX.Element | null {
  const { t } = useI18n();
  if (script === null) return null;
  const statusLabel =
    script.status === 'used'
      ? t('posts.scriptStatusUsed')
      : script.status === 'in_production'
        ? t('posts.scriptStatusInProduction')
        : script.status === 'ready'
          ? t('posts.scriptStatusReady')
          : script.status === 'discarded'
            ? t('posts.scriptStatusDiscarded')
            : script.status;
  return (
    <DetailSection
      label={t('posts.scriptTitle')}
      labelAs="h2"
      actions={<Badge variant="outline">{statusLabel}</Badge>}
    >
      <div className="mt-3 rounded-xl bg-secondary px-3.5 py-2.5">
        <p className="text-sm font-semibold text-primary">{script.title}</p>
        <p className="mt-1 text-sm leading-relaxed text-primary">{script.hook}</p>
        <Link href="/posts/scripts" className="mt-2 inline-block text-sm font-semibold text-primary underline-offset-4 hover:underline">
          {t('posts.scriptView')}
        </Link>
      </div>
    </DetailSection>
  );
}
