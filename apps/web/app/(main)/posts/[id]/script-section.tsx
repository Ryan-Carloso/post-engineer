'use client';

import Link from 'next/link';
import type { PostScriptFacts } from '@/lib/slot-detail';
import { useI18n } from '@/lib/i18n/provider';
import { Badge } from '@/components/ui/badge';

export function ScriptSection({ script }: { script: PostScriptFacts | null }): React.JSX.Element | null {
  const { t } = useI18n();
  if (script === null) return null;
  const statusLabel =
    script.status === 'used'
      ? t('posts.scriptStatusUsed')
      : script.status === 'in_production'
        ? t('posts.scriptStatusInProduction')
        : script.status;
  return (
    <section aria-label={t('posts.scriptTitle')} className="mt-6">
      <div className="flex items-center gap-2">
        <h2 className="text-sm font-semibold text-primary">{t('posts.scriptTitle')}</h2>
        <Badge variant="outline">{statusLabel}</Badge>
      </div>
      <div className="mt-3 rounded-xl bg-secondary px-3.5 py-2.5">
        <p className="text-sm font-semibold text-primary">{script.title}</p>
        <p className="mt-1 text-sm leading-relaxed text-primary">{script.hook}</p>
        <Link href="/posts/scripts" className="mt-2 inline-block text-sm font-semibold text-primary underline-offset-4 hover:underline">
          {t('posts.scriptView')}
        </Link>
      </div>
    </section>
  );
}
