'use client';

import { useState } from 'react';
import { CheckCircle2, FileText } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { ScriptReviewCard } from '@/components/ui/script-review-card';
import { usePersonasQuery } from '@/lib/api';
import type { TranslationKey } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/provider';
import { useScriptSpeech } from '@/lib/use-script-speech';
import { useDraftScriptsQuery, useReviewScriptMutation, type ScriptDecision } from '@/lib/video-scripts-client';

type Feedback = { tone: 'success' | 'error'; key: TranslationKey } | null;

function feedbackFor(decision: ScriptDecision, success: boolean, code: string | null): Feedback {
  if (success) return { tone: 'success', key: decision === 'approve' ? 'scripts.approved' : 'scripts.rejected' };
  if (code === 'SCRIPT_STATE_CONFLICT') return { tone: 'error', key: 'scripts.stateConflict' };
  if (code === 'SCRIPT_SOURCES_MISSING') return { tone: 'error', key: 'scripts.sourcesMissing' };
  return { tone: 'error', key: 'scripts.reviewError' };
}

export function ScriptsList({ personaId }: { personaId?: string }) {
  const { t, locale } = useI18n();
  const speech = useScriptSpeech(locale);
  const drafts = useDraftScriptsQuery(personaId);
  const personas = usePersonasQuery();
  const review = useReviewScriptMutation();
  const [feedback, setFeedback] = useState<Feedback>(null);
  const personaName = (personaId: string): string =>
    personas.data?.find((persona) => persona.id === personaId)?.name ?? t('posts.personaFallback');

  const decide = (id: string, decision: ScriptDecision, note: string | null) => {
    setFeedback(null);
    if (speech.speakingId === id) speech.stop();
    review.mutate(
      { id, decision, note },
      {
        onSuccess: (result) => setFeedback(feedbackFor(decision, result.success, result.success ? null : result.code)),
        onError: () => setFeedback({ tone: 'error', key: 'scripts.reviewError' }),
      },
    );
  };

  const scripts = drafts.data?.scripts ?? [];

  return (
    <>
      {feedback !== null && (
        <p
          role={feedback.tone === 'error' ? 'alert' : 'status'}
          data-testid={feedback.tone === 'error' ? 'scripts-error' : 'scripts-feedback'}
          className={
            feedback.tone === 'error'
              ? 'mb-4 rounded-lg bg-destructive-soft px-3 py-2 text-sm text-destructive'
              : 'mb-4 rounded-lg bg-success-soft px-3 py-2 text-sm text-success'
          }
        >
          {t(feedback.key)}
        </p>
      )}
      {drafts.isLoading ? (
        <div aria-busy="true" aria-label={t('scripts.loading')} data-testid="scripts-loading" className="space-y-3">
          <div className="skeleton-shimmer h-48 w-full rounded-2xl" />
          <div className="skeleton-shimmer h-48 w-full rounded-2xl" />
        </div>
      ) : drafts.isError ? (
        <EmptyState
          icon={FileText}
          title={t('scripts.loadError')}
          description={t('scripts.loadErrorBody')}
          action={
            <Button
              type="button"
              size="sm"
              data-testid="scripts-retry"
              onClick={() => {
                void drafts.refetch();
              }}
            >
              {t('scripts.retry')}
            </Button>
          }
        />
      ) : scripts.length === 0 ? (
        <EmptyState icon={CheckCircle2} title={t('scripts.emptyTitle')} description={t('scripts.emptyBody')} />
      ) : (
        <div className="space-y-4">
          {drafts.data?.truncated === true && (
            <p data-testid="scripts-truncated" className="text-xs text-muted-foreground">
              {t('scripts.truncated', { count: scripts.length })}
            </p>
          )}
          {scripts.map((script) => (
            <ScriptReviewCard
              key={script.id}
              script={script}
              personaName={personaName(script.personaId)}
              pending={review.isPending && review.variables?.id === script.id}
              listen={{
                languageOptions: speech.languageOptions,
                language: speech.language,
                speaking: speech.speakingId === script.id,
                failed: speech.failedId === script.id,
                onLanguageChange: speech.setLanguage,
                onListen: () => speech.speak(script.id, `${script.hook}\n\n${script.body}`),
                onStop: speech.stop,
              }}
              onDecide={(decision, note) => decide(script.id, decision, note)}
            />
          ))}
        </div>
      )}
    </>
  );
}
