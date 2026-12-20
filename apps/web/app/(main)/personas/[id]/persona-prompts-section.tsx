'use client';

import Link from 'next/link';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { InlineFieldError } from '@/components/ui/form-field';
import { SectionHeader } from '@/components/ui/section-header';
import { SpinnerIcon } from '@/lib/ui';
import { useI18n } from '@/lib/i18n/provider';
import { legacyPromptKind, type PromptKind } from '@/lib/contracts/prompts';
import type { PersonaPipelineGraph } from '@/lib/contracts/persona-pipeline';
import type { TranslationKey } from '@/lib/i18n';
import { matchPipelineTemplate } from '@/lib/contracts/persona-pipeline-templates';
import { usePersonaPipelineQuery } from '@/lib/persona-pipeline-api';
import { resolveStepRecipeContext } from '@/lib/setup-recipe';
import { usePersonaPromptsQuery, useTogglePromptPersonaMutation, useUserPromptsQuery } from '@/lib/use-user-prompts';
import type { PromptSummary } from '@/lib/user-prompts-types';
import { PROMPT_KIND_LABEL_KEYS } from '@/app/recipes/components/user-prompt-form';
import { PromptSourceBadge } from '@/app/recipes/components/prompt-source-badge';
import { PIPELINE_NODE_LABEL } from '../../persona/pipeline/pipeline-node-meta';

type PromptListing = ReturnType<typeof usePersonaPromptsQuery>['data'];

function listingPrompts(data: PromptListing): PromptSummary[] | null {
  if (data === undefined || !data.success) return null;
  return data.body.prompts;
}

function promptDetailHref(slug: string): string {
  return `/recipes/${encodeURIComponent(slug)}`;
}

type Translate = (key: TranslationKey, vars?: Record<string, string | number>) => string;

function buildSuggestions(graph: PersonaPipelineGraph | null, t: Translate): Map<PromptKind, string[]> {
  const suggestions = new Map<PromptKind, string[]>();
  if (graph === null) return suggestions;
  const templateSlug = matchPipelineTemplate(graph);
  for (const node of graph.nodes) {
    const kind = resolveStepRecipeContext(node, templateSlug).promptKind;
    const label = t(PIPELINE_NODE_LABEL[node.type]);
    const labels = suggestions.get(kind);
    if (labels === undefined) {
      suggestions.set(kind, [label]);
    } else if (!labels.includes(label)) {
      labels.push(label);
    }
  }
  return suggestions;
}

interface PromptBadgesProps {
  prompt: PromptSummary;
}

function PromptBadges({ prompt }: PromptBadgesProps): React.ReactElement {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Badge variant="muted" data-testid={`persona-prompt-kind-${prompt.slug}`}>
        {t(PROMPT_KIND_LABEL_KEYS[legacyPromptKind(prompt.kind)])}
      </Badge>
      <PromptSourceBadge
        slug={prompt.slug}
        source={prompt.source}
        verified={prompt.verified}
        isPublic={prompt.visibility === 'public'}
      />
    </div>
  );
}

interface PromptTitleProps {
  prompt: PromptSummary;
}

function PromptTitle({ prompt }: PromptTitleProps): React.ReactElement {
  return (
    <div className="min-w-0">
      <h3 className="truncate text-base font-bold tracking-tight text-ink">
        <Link href={promptDetailHref(prompt.slug)} className="hover:text-brand hover:underline">
          {prompt.title}
        </Link>
      </h3>
      <p className="font-mono text-xs text-muted-text">{prompt.slug}</p>
    </div>
  );
}

interface LinkedPromptCardProps {
  prompt: PromptSummary;
  suggestions: Map<PromptKind, string[]>;
  pipelineLoaded: boolean;
  pending: boolean;
  onUnlink: () => void;
}

function LinkedPromptCard({
  prompt,
  suggestions,
  pipelineLoaded,
  pending,
  onUnlink,
}: LinkedPromptCardProps): React.ReactElement {
  const { t } = useI18n();
  const labels = suggestions.get(legacyPromptKind(prompt.kind));
  return (
    <Card as="li" padding="sm" data-testid={`persona-prompt-linked-${prompt.slug}`} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <PromptTitle prompt={prompt} />
        <PromptBadges prompt={prompt} />
      </div>
      {pipelineLoaded ? (
        <p className="text-xs text-muted-text" data-testid={`persona-prompt-pipeline-${prompt.slug}`}>
          {labels !== undefined && labels.length > 0
            ? t('userPrompts.personaPromptsPipelineNodes', { nodes: labels.join(', ') })
            : t('userPrompts.personaPromptsPipelineNone')}
        </p>
      ) : null}
      <div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={pending}
          data-testid={`persona-prompt-unlink-${prompt.slug}`}
          onClick={onUnlink}
        >
          {t('userPrompts.personaPromptsUnlink')}
        </Button>
      </div>
    </Card>
  );
}

interface OtherPromptCardProps {
  prompt: PromptSummary;
  pending: boolean;
  onLink: () => void;
}

function OtherPromptCard({ prompt, pending, onLink }: OtherPromptCardProps): React.ReactElement {
  const { t } = useI18n();
  return (
    <Card as="li" padding="sm" data-testid={`persona-prompt-other-${prompt.slug}`} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <PromptTitle prompt={prompt} />
        <PromptBadges prompt={prompt} />
      </div>
      <div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={pending}
          data-testid={`persona-prompt-link-${prompt.slug}`}
          onClick={onLink}
        >
          {t('userPrompts.personaPromptsLink')}
        </Button>
      </div>
    </Card>
  );
}

interface OtherPromptsListProps {
  allOwnLoaded: PromptSummary[] | null;
  otherPrompts: PromptSummary[];
  pendingSlug: string | undefined;
  onLink: (prompt: PromptSummary) => void;
}

function OtherPromptsList({
  allOwnLoaded,
  otherPrompts,
  pendingSlug,
  onLink,
}: OtherPromptsListProps): React.ReactElement {
  const { t } = useI18n();
  if (allOwnLoaded !== null && allOwnLoaded.length === 0) {
    return (
      <p className="text-sm text-ink-soft" data-testid="persona-prompts-no-own">
        {t('userPrompts.personaPromptsNoOwn')}{' '}
        <Link href="/prompts" className="font-medium text-brand hover:underline">
          {t('userPrompts.personaPromptsCreateLink')}
        </Link>
      </p>
    );
  }
  if (otherPrompts.length === 0) {
    return (
      <p className="text-sm text-ink-soft" data-testid="persona-prompts-all-linked">
        {t('userPrompts.personaPromptsAllLinked')}
      </p>
    );
  }
  return (
    <ul className="space-y-3">
      {otherPrompts.map((prompt) => (
        <OtherPromptCard
          key={prompt.slug}
          prompt={prompt}
          pending={pendingSlug === prompt.slug}
          onLink={() => onLink(prompt)}
        />
      ))}
    </ul>
  );
}

export default function PersonaPromptsSection({ personaId }: { personaId: string }): React.ReactElement {
  const { t } = useI18n();
  const linkedQuery = usePersonaPromptsQuery(personaId);
  const allQuery = useUserPromptsQuery();
  const pipelineQuery = usePersonaPipelineQuery(personaId);
  const toggle = useTogglePromptPersonaMutation();

  const linked = listingPrompts(linkedQuery.data);
  const allOwnLoaded = listingPrompts(allQuery.data);
  const allOwn = allOwnLoaded === null ? null : allOwnLoaded.filter((prompt) => prompt.source === 'own');
  const loading = linkedQuery.isPending || allQuery.isPending;

  const pipelineGraph = pipelineQuery.data?.ok === true ? pipelineQuery.data.value.graph : null;
  const pipelineLoaded = pipelineGraph !== null;
  const suggestions = buildSuggestions(pipelineGraph, t);

  const pendingSlug = toggle.isPending ? toggle.variables?.prompt.slug : undefined;
  const saveFailed = toggle.isError || (toggle.data !== undefined && !toggle.data.success);

  const retry = (): void => {
    void linkedQuery.refetch();
    void allQuery.refetch();
  };

  if (loading) {
    return (
      <div className="mx-auto w-full max-w-4xl">
        <p className="flex items-center gap-2 text-sm text-muted-text" data-testid="persona-prompts-loading">
          <SpinnerIcon />
        </p>
      </div>
    );
  }

  if (linked === null || allOwn === null) {
    return (
      <div className="mx-auto w-full max-w-4xl space-y-3" data-testid="persona-prompts-section">
        <InlineFieldError className="mt-0" data-testid="persona-prompts-load-error" message={t('userPrompts.personaPromptsLoadError')} />
        <Button
          type="button"
          variant="outline"
          size="sm"
          data-testid="persona-prompts-retry"
          disabled={linkedQuery.isFetching || allQuery.isFetching}
          onClick={retry}
        >
          {t('userPrompts.retry')}
        </Button>
      </div>
    );
  }

  const linkedPrompts = linked;
  const linkedSlugs = new Set(linkedPrompts.map((prompt) => prompt.slug));
  const otherPrompts = allOwn.filter((prompt) => !linkedSlugs.has(prompt.slug));

  const toggleLink = (prompt: PromptSummary, isLinked: boolean): void => {
    toggle.mutate({ prompt, personaId, linked: isLinked });
  };

  return (
    <section data-testid="persona-prompts-section" className="mx-auto w-full max-w-4xl space-y-6">
      <SectionHeader
        size="lg"
        title={t('userPrompts.personaPromptsLinkedTitle')}
        description={t('userPrompts.personaPromptsHint')}
        actions={(
          <Link
            href="/prompts"
            data-testid="persona-prompts-library-link"
            className="text-sm font-medium text-brand hover:underline"
          >
            {t('userPrompts.personaPromptsLibraryLink')}
          </Link>
        )}
      />

      {saveFailed ? (
        <InlineFieldError className="mt-0" data-testid="persona-prompts-save-error" message={t('userPrompts.personaPromptsSaveError')} />
      ) : null}

      {linkedPrompts.length === 0 ? (
        <p className="text-sm text-ink-soft" data-testid="persona-prompts-linked-empty">
          {t('userPrompts.personaPromptsLinkedEmpty')}
        </p>
      ) : (
        <ul className="space-y-3">
          {linkedPrompts.map((prompt) => (
            <LinkedPromptCard
              key={prompt.slug}
              prompt={prompt}
              suggestions={suggestions}
              pipelineLoaded={pipelineLoaded}
              pending={pendingSlug === prompt.slug}
              onUnlink={() => toggleLink(prompt, true)}
            />
          ))}
        </ul>
      )}

      <div className="space-y-3 border-t border-hairline pt-6">
        <h2 className="text-base font-semibold tracking-tight text-ink">{t('userPrompts.personaPromptsOtherTitle')}</h2>
        <OtherPromptsList
          allOwnLoaded={allOwnLoaded}
          otherPrompts={otherPrompts}
          pendingSlug={pendingSlug}
          onLink={(prompt) => toggleLink(prompt, false)}
        />
      </div>
    </section>
  );
}
