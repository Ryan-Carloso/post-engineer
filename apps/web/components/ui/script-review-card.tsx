'use client';

import { useId, useState } from 'react';
import { Check, ExternalLink, ShieldAlert, ShieldCheck, X } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { ScriptListenControls, type ScriptListenProps } from '@/components/ui/script-listen-controls';
import { VIDEO_SCRIPT_NOTE_MAX, type VideoScript } from '@/lib/contracts/video-scripts';
import { useI18n } from '@/lib/i18n/provider';
import { INPUT_CLASS } from '@/lib/ui';
import { SectionLabel } from '@/components/ui/section-label';
import { FieldLabel } from '@/components/ui/form-field';
import { cn } from '@/lib/utils';
import type { ScriptDecision } from '@/lib/video-scripts-client';

function hostOf(url: string): string {
  return URL.canParse(url) ? new URL(url).hostname : url;
}

export function ScriptReviewCard({
  script,
  personaName,
  pending,
  listen,
  onDecide,
}: {
  script: VideoScript;
  personaName: string;
  pending: boolean;
  listen: ScriptListenProps;
  onDecide: (decision: ScriptDecision, note: string | null) => void;
}) {
  const { t } = useI18n();
  const noteId = useId();
  const [note, setNote] = useState('');
  const verified = script.sources.length > 0 && script.sourcesVerifiedAt !== null;
  const trimmed = note.trim();
  const decide = (decision: ScriptDecision) => onDecide(decision, trimmed.length > 0 ? trimmed : null);

  return (
    <article
      data-testid="script-review-card"
      data-script-id={script.id}
      className="space-y-4 rounded-2xl border border-line bg-card p-4 shadow-[0_10px_30px_rgba(13,43,69,0.06)] sm:p-5"
    >
      <header className="space-y-1">
        <p className="text-xs font-semibold text-muted-foreground">{personaName}</p>
        <h2 className="text-base leading-snug font-bold text-primary">{script.title}</h2>
      </header>

      <ScriptListenControls listen={listen} disabled={pending} />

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
        <p
          data-testid={verified ? 'script-sources-verified' : 'script-sources-missing'}
          className={cn(
            'flex items-start gap-1.5 rounded-lg px-3 py-2 text-xs font-medium',
            verified ? 'bg-success-soft text-success' : 'bg-warning-soft text-warning',
          )}
        >
          {verified ? (
            <ShieldCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          ) : (
            <ShieldAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          )}
          {verified ? t('scripts.sourcesVerified') : t('scripts.sourcesMissing')}
        </p>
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

      <div>
        <FieldLabel htmlFor={noteId}>
          {t('scripts.noteLabel')}
        </FieldLabel>
        <textarea
          id={noteId}
          data-testid="script-review-note"
          value={note}
          onChange={(event) => setNote(event.target.value)}
          maxLength={VIDEO_SCRIPT_NOTE_MAX}
          rows={2}
          disabled={pending}
          placeholder={t('scripts.notePlaceholder')}
          className={cn(INPUT_CLASS, 'resize-y')}
        />
      </div>

      <div className="grid grid-cols-2 gap-2">
        <Button
          type="button"
          variant="outline"
          data-testid="script-reject"
          className="h-11 border-destructive/40 text-destructive hover:bg-destructive-soft hover:text-destructive"
          disabled={pending}
          onClick={() => decide('reject')}
        >
          <X className="size-4" aria-hidden />
          {t('scripts.reject')}
        </Button>
        <Button
          type="button"
          data-testid="script-approve"
          className="h-11 bg-success text-white hover:bg-success/90"
          disabled={pending || !verified}
          onClick={() => decide('approve')}
        >
          <Check className="size-4" aria-hidden />
          {t('scripts.approve')}
        </Button>
      </div>
    </article>
  );
}
