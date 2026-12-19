'use client';

import { FileText } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { ScriptCard } from '@/components/ui/script-card';
import { usePersonasQuery } from '@/lib/api';
import { useI18n } from '@/lib/i18n/provider';
import { useScriptSpeech } from '@/lib/use-script-speech';
import { useReadyScriptsQuery } from '@/lib/video-scripts-client';
import { DeferredLoading } from '@/components/ui/deferred-loading';

export function ScriptsList({ personaId }: { personaId?: string }) {
  const { t, locale } = useI18n();
  const speech = useScriptSpeech(locale);
  const ready = useReadyScriptsQuery(personaId);
  const personas = usePersonasQuery();
  const personaName = (personaId: string): string =>
    personas.data?.find((persona) => persona.id === personaId)?.name ?? t('posts.personaFallback');

  const scripts = ready.data?.scripts ?? [];

  return (
    <>
      {ready.isLoading ? (
        <DeferredLoading loading label={t('scripts.loading')} className="py-10" />
      ) : ready.isError ? (
        <EmptyState
          tone="error"
          icon={FileText}
          title={t('scripts.loadError')}
          description={t('scripts.loadErrorBody')}
          action={
            <Button
              type="button"
              size="sm"
              data-testid="scripts-retry"
              onClick={() => {
                void ready.refetch();
              }}
            >
              {t('scripts.retry')}
            </Button>
          }
        />
      ) : scripts.length === 0 ? (
        <EmptyState icon={FileText} title={t('scripts.emptyTitle')} description={t('scripts.emptyBody')} />
      ) : (
        <div className="space-y-4">
          {ready.data?.truncated === true && (
            <p data-testid="scripts-truncated" className="text-xs text-muted-foreground">
              {t('scripts.truncated', { count: scripts.length })}
            </p>
          )}
          {scripts.map((script) => (
            <ScriptCard
              key={script.id}
              script={script}
              personaName={personaName(script.personaId)}
              listen={{
                languageOptions: speech.languageOptions,
                language: speech.language,
                speaking: speech.speakingId === script.id,
                failed: speech.failedId === script.id,
                onLanguageChange: speech.setLanguage,
                onListen: () => speech.speak(script.id, `${script.hook}\n\n${script.body}`),
                onStop: speech.stop,
              }}
            />
          ))}
        </div>
      )}
    </>
  );
}
