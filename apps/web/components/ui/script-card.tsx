'use client';

import { ExternalLink, ShieldCheck } from 'lucide-react';

import { ScriptListenControls, type ScriptListenProps } from '@/components/ui/script-listen-controls';
import type { VideoScript } from '@/lib/contracts/video-scripts';
import { useI18n } from '@/lib/i18n/provider';
import { SectionLabel } from '@/components/ui/section-label';
import { Card } from '@/components/ui/card';

function hostOf(url: string): string {
  return URL.canParse(url) ? new URL(url).hostname : url;
}

export function ScriptCard({
  script,
  personaName,
  listen,
}: {
  script: VideoScript;
  personaName: string;
  listen: ScriptListenProps;
}) {
  const { t } = useI18n();
  const verified = script.sources.length > 0 && script.sourcesVerifiedAt !== null;

  return (
    <Card as="article" padding="sm"
      data-testid="script-card"
      data-script-id={script.id}
      className="space-y-4"
    >
      <header className="space-y-1">
        <p className="text-xs font-semibold text-muted-foreground">{personaName}</p>
        <h2 className="text-base leading-snug font-bold text-primary">{script.title}</h2>
      </header>

      <ScriptListenControls listen={listen} />

      <section className="space-y-1">
        <SectionLabel as="h3">{t('scripts.hook')}</SectionLabel>
        <p className="text-sm font-semibold text-ink">{script.hook}</p>
      </section>

      <section className="space-y-1">
        <SectionLabel as="h3">{t('scripts.body')}</SectionLabel>
        <p className="max-h-64 overflow-y-auto pr-1 text-sm leading-relaxed whitespace-pre-line text-ink">{script.body}</p>
      </section>

      <section className="space-y-2" data-testid="script-sources">
        <SectionLabel as="h3">{t('scripts.sources', { count: script.sources.length })}</SectionLabel>
        {verified && (
          <p
            data-testid="script-sources-verified"
            className="flex items-start gap-1.5 rounded-lg bg-success-soft px-3 py-2 text-xs font-medium text-success"
          >
            <ShieldCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            {t('scripts.sourcesVerified')}
          </p>
        )}
        {script.sources.length > 0 && (
          <ol className="space-y-2">
            {script.sources.map((source, index) => (
              <li key={`${index}:${source.url}`} className="rounded-lg border border-line px-3 py-2">
                <a
                  href={source.url}
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                  className="inline-flex max-w-full items-center gap-1 text-sm font-semibold text-primary underline-offset-2 hover:underline"
                >
                  <span className="truncate">{source.title}</span>
                  <ExternalLink className="size-3.5 shrink-0" aria-hidden />
                </a>
                <p className="truncate text-xs text-muted-foreground">{hostOf(source.url)}</p>
                <blockquote className="mt-1.5 border-l-2 border-line pl-2 text-xs text-ink italic">
                  <span className="sr-only">{t('scripts.sourceExcerpt')}: </span>
                  {source.excerpt}
                </blockquote>
              </li>
            ))}
          </ol>
        )}
      </section>
    </Card>
  );
}
