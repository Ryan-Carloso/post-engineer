'use client';

import { useState } from 'react';
import Link from 'next/link';
import { usePersonasQuery } from '@/lib/api';
import { useI18n } from '@/lib/i18n/provider';
import { ROLE_DEFINITIONS, type PipelineRoleDefinition } from '@/lib/contracts/persona-pipeline-templates';
import { SelectField } from '@/components/ui/select';
import { buildMcpInstallSnippet } from '@/lib/mcp-install-prompt';
import { buildSetupRecipe } from '@/lib/setup-recipe';
import { useCopyText } from '@/lib/use-copy-text';
import type { TranslationKey } from '@/lib/i18n';
import { useSignedIn } from '../viewer-context';
import SignInCta from './sign-in-cta';

const ROLE_NAMES = ['Ideator', 'Generator', 'Editor', 'Publisher'] as const;

const ROLE_LABEL_KEYS: Record<(typeof ROLE_NAMES)[number], TranslationKey> = {
  Ideator: 'personaPipeline.roleIdeator',
  Generator: 'personaPipeline.roleGenerator',
  Editor: 'personaPipeline.roleEditor',
  Publisher: 'personaPipeline.rolePublisher',
};

const EMPTY_PERSONAS: never[] = [];

function RoleSetupRecipesInner() {
  const { t, locale } = useI18n();
  const personasQuery = usePersonasQuery();
  const [personaId, setPersonaId] = useState<string | null>(null);
  const [role, setRole] = useState<string>('Ideator');
  const { copied, copy } = useCopyText();

  if (personasQuery.isPending) {
    return (
      <div data-testid="role-recipe-loading" aria-busy="true" className="animate-pulse space-y-3">
        <div className="h-10 rounded-xl bg-line" />
        <div className="h-40 rounded-xl bg-line" />
      </div>
    );
  }

  if (personasQuery.isError) {
    return (
      <div className="space-y-3">
        <p role="alert" className="text-sm text-destructive">{t('personaPipeline.setupRecipeLoadError')}</p>
        <button
          type="button"
          data-testid="role-recipe-retry"
          onClick={() => void personasQuery.refetch()}
          className="rounded-xl bg-ink px-4 py-2 text-sm font-semibold text-on-ink"
        >
          {t('personaPipeline.setupRecipeRetry')}
        </button>
      </div>
    );
  }

  const personas = personasQuery.data === undefined ? EMPTY_PERSONAS : personasQuery.data;
  const selectedPersona = personas.find((persona) => persona.id === personaId) ?? personas[0];
  const definition: PipelineRoleDefinition = ROLE_DEFINITIONS[role] ?? ROLE_DEFINITIONS.Ideator;
  const roleLabel =
    role in ROLE_LABEL_KEYS ? t(ROLE_LABEL_KEYS[role as (typeof ROLE_NAMES)[number]]) : role;
  const recipe =
    selectedPersona === undefined
      ? null
      : buildSetupRecipe({
        personaId: selectedPersona.id,
        personaName: selectedPersona.name,
        role: roleLabel,
        pipelineSlug: null,
        nodeId: null,
        routine: null,
        promptKind: definition.suggestedPromptKind,
        instructions: definition.instructions,
        mcpInstallSnippet: buildMcpInstallSnippet(locale),
        locale,
      });

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block text-sm font-medium text-ink">
          {t('personaPipeline.setupRecipePersonaLabel')}
          <SelectField
            data-testid="role-recipe-persona"
            disabled={personas.length === 0}
            value={selectedPersona === undefined ? null : selectedPersona.id}
            placeholder={t('personaPipeline.setupRecipePersonaLabel')}
            onValueChange={setPersonaId}
            options={personas.map((persona) => ({ value: persona.id, label: persona.name }))}
          />
        </label>
        <label className="block text-sm font-medium text-ink">
          {t('personaPipeline.setupRecipeRoleLabel')}
          <SelectField
            data-testid="role-recipe-role"
            disabled={personas.length === 0}
            value={role}
            onValueChange={setRole}
            options={ROLE_NAMES.map((name) => ({ value: name, label: t(ROLE_LABEL_KEYS[name]) }))}
          />
        </label>
      </div>
      {personas.length === 0 ? (
        <Link data-testid="role-recipe-create-persona" href="/personas" className="text-sm font-semibold text-brand underline">
          {t('personaPipeline.setupRecipeCreatePersona')}
        </Link>
      ) : null}
      {personas.length > 0 && recipe !== null ? (
        <div className="space-y-3">
          <pre data-testid="role-setup-recipe" className="overflow-auto rounded-2xl border border-line bg-card p-4 text-xs leading-5 whitespace-pre-wrap text-ink">
            {recipe}
          </pre>
          <button
            type="button"
            data-testid="role-recipe-copy"
            onClick={() => copy(recipe)}
            className="rounded-xl bg-ink px-4 py-2 text-sm font-semibold text-on-ink"
          >
            {copied ? t('personaPipeline.setupRecipeCopied') : t('personaPipeline.setupRecipeCopy')}
          </button>
        </div>
      ) : null}
    </div>
  );
}

export default function RoleSetupRecipes() {
  const { t } = useI18n();
  const signedIn = useSignedIn();
  if (!signedIn) {
    return <SignInCta label={t('recipes.signInCta')} hint={t('recipes.signInHint')} />;
  }
  return <RoleSetupRecipesInner />;
}
