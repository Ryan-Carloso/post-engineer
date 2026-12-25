'use client';

import Link from 'next/link';
import { useI18n } from '@/lib/i18n/provider';
import { InlineFieldError } from '@/components/ui/form-field';
import { CheckIcon, PlusIcon, SpinnerIcon } from '@/lib/ui';
import { usePromptPersonasQuery, useSetPromptPersonasMutation } from '@/lib/use-user-prompts';
import { RollingNumber } from '@/components/motion/rolling-number';
import { cn } from '@/lib/utils';
import { SectionHeader } from '@/components/ui/section-header';
import { Button } from '@/components/ui/button';

export default function PromptPersonasSection({ slug }: { slug: string }): React.ReactElement {
  const { t } = useI18n();
  const query = usePromptPersonasQuery(slug);
  const mutation = useSetPromptPersonasMutation();

  const personas = query.data !== undefined && query.data.success ? query.data.body.personas : null;
  const linkedIds = personas === null ? [] : personas.filter((persona) => persona.linked).map((persona) => persona.id);
  const linkedCount = linkedIds.length;

  const toggle = (personaId: string): void => {
    const next = linkedIds.includes(personaId)
      ? linkedIds.filter((id) => id !== personaId)
      : [...linkedIds, personaId];
    mutation.mutate({ slug, personaIds: next });
  };

  return (
    <section data-testid="prompt-personas-section" className="mt-10 border-t border-hairline pt-6">
      <SectionHeader
        size="lg"
        title={t('userPrompts.personasTitle')}
        description={t('userPrompts.personasHint')}
        actions={
          linkedCount > 0 ? (
            <span data-testid="prompt-personas-count" className="text-xs font-semibold text-muted-text">
              <RollingNumber value={String(linkedCount)} amount={linkedCount} pulse />
            </span>
          ) : null
        }
      />

      {query.isPending ? (
        <p className="mt-4 flex items-center gap-2 text-sm text-muted-text" data-testid="prompt-personas-loading">
          <SpinnerIcon />
        </p>
      ) : query.isError || personas === null ? (
        <InlineFieldError className="mt-4" message={t('userPrompts.personasError')} />
      ) : personas.length === 0 ? (
        <p className="mt-4 text-sm text-ink-soft">
          {t('userPrompts.personasEmpty')}{' '}
          <Link href="/persona" className="font-medium text-brand hover:underline">
            {t('userPrompts.personasCreate')}
          </Link>
        </p>
      ) : (
        <ul className="mt-4 flex flex-wrap gap-2">
          {personas.map((persona) => (
            <li key={persona.id}>
              <Button variant="ghost"
                type="button"
                aria-pressed={persona.linked}
                disabled={mutation.isPending}
                onClick={() => toggle(persona.id)}
                data-testid={`prompt-persona-${persona.id}`}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-medium transition-colors disabled:opacity-100',
                  persona.linked
                    ? 'border-brand bg-brand/10 text-ink'
                    : 'border-hairline bg-card text-ink-soft hover:border-brand/40 hover:text-ink',
                )}
              >
                <span className={persona.linked ? 'text-brand' : 'text-muted-text'}>
                  {persona.linked ? <CheckIcon /> : <PlusIcon />}
                </span>
                {persona.name}
              </Button>
            </li>
          ))}
        </ul>
      )}

      {mutation.isError || (mutation.data !== undefined && !mutation.data.success) ? (
        <InlineFieldError className="mt-3" message={t('userPrompts.personasSaveError')} />
      ) : null}
    </section>
  );
}
