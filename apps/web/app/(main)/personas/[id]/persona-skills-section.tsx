'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { FieldLabel, InlineFieldError } from '@/components/ui/form-field';
import { SectionHeader } from '@/components/ui/section-header';
import { SpinnerIcon } from '@/lib/ui';
import { cn } from '@/lib/utils';
import { useI18n } from '@/lib/i18n/provider';
import type { TranslationKey } from '@/lib/i18n';
import {
  PersonaSkillApiError,
  useCreatePersonaSkillMutation,
  usePersonaSkillQuery,
  usePersonaSkillsQuery,
  useUpdatePersonaSkillMutation,
} from '@/lib/persona-skills-api';
import {
  PERSONA_SKILL_DESCRIPTION_MAX_LENGTH,
  PERSONA_SKILL_NAME_MAX_LENGTH,
  PERSONA_SKILL_SLUG_PATTERN,
  parsePersonaSkillMarkdown,
} from '@/lib/contracts/persona-skills';

const INPUT_CLASS = 'w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink';

function skillErrorMessage(error: Error, fallback: TranslationKey, t: ReturnType<typeof useI18n>['t']): string {
  if (error instanceof PersonaSkillApiError) {
    if (error.code === 'PERSONA_SKILL_SLUG_TAKEN') return t('personaSkills.errSlugTaken');
    if (error.code === 'PERSONA_SKILL_LIMIT_REACHED') return t('personaSkills.errLimit');
    if (error.code === 'PERSONA_SKILL_VERSION_CONFLICT') return t('personaSkills.errConflict');
    if (error.status === 400 && error.detail !== null) return t('personaSkills.errInvalid', { detail: error.detail });
  }
  return t(fallback);
}

function defaultMarkdown(name: string, description: string, body: string): string {
  return `# ${name}\n\n${description}\n\n---\n\n${body}`;
}

type Selection = { mode: 'list' } | { mode: 'create' } | { mode: 'edit'; slug: string };

export default function PersonaSkillsSection({ personaId }: { personaId: string }): React.ReactElement {
  const { t } = useI18n();
  const query = usePersonaSkillsQuery(personaId);
  const [selection, setSelection] = useState<Selection>({ mode: 'list' });

  return (
    <section data-testid="persona-skills-section" className="mx-auto w-full max-w-4xl space-y-6">
      <SectionHeader
        size="lg"
        title={t('personaSkills.title')}
        description={t('personaSkills.note')}
        actions={(
          <Button type="button" variant="default" size="sm" data-testid="persona-skill-new" onClick={() => setSelection({ mode: 'create' })}>
            {t('personaSkills.new')}
          </Button>
        )}
      />
      {selection.mode === 'create' ? (
        <PersonaSkillEditor personaId={personaId} mode="create" onDone={() => setSelection({ mode: 'list' })} />
      ) : null}
      {query.isPending ? (
        <p className="flex items-center gap-2 text-sm text-muted-text" data-testid="persona-skills-loading"><SpinnerIcon /></p>
      ) : null}
      {query.isError ? <InlineFieldError message={t('personaSkills.loadError')} /> : null}
      {query.data !== undefined && query.data.length === 0 && selection.mode !== 'create' ? (
        <p className="text-sm text-ink-soft" data-testid="persona-skills-empty">{t('personaSkills.empty')}</p>
      ) : null}
      {query.data !== undefined && query.data.length > 0 ? (
        <ul className="space-y-3" data-testid="persona-skills-list">
          {query.data.map((skill) => (
            <Card as="li" key={skill.slug} padding="sm" data-testid={`persona-skill-${skill.slug}`} className="space-y-2">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="truncate text-base font-bold tracking-tight text-ink">{skill.name}</h3>
                  <p className="font-mono text-xs text-muted-text">{skill.slug} · v{skill.version}</p>
                  <p className="mt-1 text-sm text-ink-soft">{skill.description}</p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-testid={`persona-skill-edit-${skill.slug}`}
                  onClick={() => setSelection({ mode: 'edit', slug: skill.slug })}
                >
                  {t('personaSkills.edit')}
                </Button>
              </div>
              {selection.mode === 'edit' && selection.slug === skill.slug ? (
                <PersonaSkillEditor personaId={personaId} mode="edit" slug={skill.slug} onDone={() => setSelection({ mode: 'list' })} />
              ) : null}
            </Card>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

interface PersonaSkillEditorProps {
  personaId: string;
  mode: 'create' | 'edit';
  slug?: string;
  onDone: () => void;
}

function PersonaSkillEditor({ personaId, mode, slug, onDone }: PersonaSkillEditorProps) {
  if (mode === 'edit' && slug !== undefined) {
    return <PersonaSkillEditForm key={slug} personaId={personaId} slug={slug} onDone={onDone} />;
  }
  return <PersonaSkillCreateForm personaId={personaId} onDone={onDone} />;
}

function PersonaSkillCreateForm({ personaId, onDone }: { personaId: string; onDone: () => void }) {
  const { t } = useI18n();
  const mutation = useCreatePersonaSkillMutation(personaId);
  const [slug, setSlug] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [body, setBody] = useState('');
  const [error, setError] = useState<string | null>(null);
  const markdown = defaultMarkdown(name.trim(), description.trim(), body.trim());

  const save = () => {
    setError(null);
    if (!PERSONA_SKILL_SLUG_PATTERN.test(slug)) {
      setError(t('personaSkills.errSlug'));
      return;
    }
    const parsed = parsePersonaSkillMarkdown(markdown);
    if (!parsed.ok) {
      setError(t('personaSkills.errInvalid', { detail: parsed.error }));
      return;
    }
    mutation.mutate({ slug, markdown }, { onSuccess: onDone, onError: (failure) => setError(skillErrorMessage(failure, 'personaSkills.errSave', t)) });
  };

  return (
    <div className="space-y-3 rounded-xl border border-line p-4" data-testid="persona-skill-create">
      <div className="grid gap-3 sm:grid-cols-2">
        <FieldLabel>
          {t('personaSkills.slugLabel')}
          <input
            className={cn(INPUT_CLASS, 'mt-1 font-mono')}
            value={slug}
            disabled={mutation.isPending}
            placeholder="product-review"
            data-testid="persona-skill-slug"
            onChange={(event) => setSlug(event.target.value)}
          />
        </FieldLabel>
        <FieldLabel>
          {t('personaSkills.nameLabel')}
          <input
            className={cn(INPUT_CLASS, 'mt-1')}
            value={name}
            maxLength={PERSONA_SKILL_NAME_MAX_LENGTH}
            disabled={mutation.isPending}
            data-testid="persona-skill-name"
            onChange={(event) => setName(event.target.value)}
          />
        </FieldLabel>
      </div>
      <FieldLabel>
        {t('personaSkills.descriptionLabel')}
        <input
          className={cn(INPUT_CLASS, 'mt-1')}
          value={description}
          maxLength={PERSONA_SKILL_DESCRIPTION_MAX_LENGTH}
          disabled={mutation.isPending}
          data-testid="persona-skill-description"
          onChange={(event) => setDescription(event.target.value)}
        />
      </FieldLabel>
      <FieldLabel>
        {t('personaSkills.bodyLabel')}
        <textarea
          className={cn(INPUT_CLASS, 'mt-1 min-h-52 resize-y font-mono text-xs leading-5')}
          value={body}
          disabled={mutation.isPending}
          placeholder={t('personaSkills.bodyPlaceholder')}
          data-testid="persona-skill-body"
          onChange={(event) => setBody(event.target.value)}
        />
      </FieldLabel>
      {error !== null ? <InlineFieldError message={error} /> : null}
      <div className="flex gap-2">
        <Button type="button" variant="default" size="sm" disabled={mutation.isPending} data-testid="persona-skill-save" onClick={save}>
          {t(mutation.isPending ? 'personaSkills.saving' : 'personaSkills.save')}
        </Button>
        <Button type="button" variant="outline" size="sm" disabled={mutation.isPending} onClick={onDone}>{t('personaSkills.cancel')}</Button>
      </div>
    </div>
  );
}

function PersonaSkillEditForm({ personaId, slug, onDone }: { personaId: string; slug: string; onDone: () => void }) {
  const { t } = useI18n();
  const query = usePersonaSkillQuery(personaId, slug);
  return (
    <div className="space-y-2 border-t border-line pt-3" data-testid={`persona-skill-editor-${slug}`}>
      {query.isPending ? <p className="text-sm text-muted-text">{t('personaSkills.loading')}</p> : null}
      {query.isError ? <InlineFieldError message={t('personaSkills.detailLoadError')} /> : null}
      {query.data !== undefined ? (
        <PersonaSkillEditFields key={query.data.updatedAt} personaId={personaId} skill={query.data} onDone={onDone} />
      ) : null}
    </div>
  );
}

function PersonaSkillEditFields({ personaId, skill, onDone }: { personaId: string; skill: { slug: string; markdown: string }; onDone: () => void }) {
  const { t } = useI18n();
  const mutation = useUpdatePersonaSkillMutation(personaId);
  const [text, setText] = useState(skill.markdown);
  const [error, setError] = useState<string | null>(null);

  const save = () => {
    setError(null);
    const parsed = parsePersonaSkillMarkdown(text);
    if (!parsed.ok) {
      setError(t('personaSkills.errInvalid', { detail: parsed.error }));
      return;
    }
    mutation.mutate({ slug: skill.slug, markdown: text }, { onSuccess: onDone, onError: (failure) => setError(skillErrorMessage(failure, 'personaSkills.errSave', t)) });
  };

  return (
    <>
      <FieldLabel>
        {t('personaSkills.markdownLabel')}
        <textarea
          className={cn(INPUT_CLASS, 'mt-1 min-h-64 resize-y font-mono text-xs leading-5')}
          value={text}
          disabled={mutation.isPending}
          data-testid="persona-skill-markdown"
          onChange={(event) => setText(event.target.value)}
        />
      </FieldLabel>
      {error !== null ? <InlineFieldError message={error} /> : null}
      <div className="flex gap-2">
        <Button type="button" variant="default" size="sm" disabled={mutation.isPending} data-testid="persona-skill-save" onClick={save}>
          {t(mutation.isPending ? 'personaSkills.saving' : 'personaSkills.save')}
        </Button>
        <Button type="button" variant="outline" size="sm" disabled={mutation.isPending} onClick={onDone}>{t('personaSkills.cancel')}</Button>
      </div>
    </>
  );
}
