'use client';

import { useState } from 'react';
import { Plus } from 'lucide-react';
import { SelectField } from '@/components/ui/select';
import { InlineFieldError } from '@/components/ui/form-field';
import {
  parsePersonaPipelineGraph,
  type PersonaPipelineGraph,
  type PipelineGraphIssue,
  type PipelineNodeType,
} from '@/lib/contracts/persona-pipeline';
import { useI18n } from '@/lib/i18n/provider';
import type { TranslationKey } from '@/lib/i18n';
import { usePersonasQuery } from '@/lib/api';
import { usePipelineGateQuery } from '@/lib/pipeline-gate';
import type { PipelineGateItem } from '@/lib/pipeline-item-view';
import {
  PIPELINE_TEMPLATES,
  PIPELINE_TEMPLATE_SLUGS,
  matchPipelineTemplate,
  type PipelineTemplateSlug,
} from '@/lib/contracts/persona-pipeline-templates';
import { usePersonaPipelineQuery, useSavePersonaPipelineMutation, type PipelineSaveInput, type PipelineSaveTarget } from '@/lib/persona-pipeline-api';
import { connectPipelineNodes, insertPipelineNode, movePipelineNode, removePipelineEdge, removePipelineNode, resizePipelineNode, updatePipelineNode } from '@/lib/persona-pipeline-edit';
import { personaKitHref } from '@/lib/persona-kit';
import { PipelineCanvas } from './pipeline-canvas';
import { PipelineConfigPanel } from './pipeline-config-panel';
import { PipelineAddMenu } from './pipeline-add-menu';
import { PipelinePersonaChip, type PipelinePersonaOption } from './pipeline-persona-chip';
import { PipelineStage, type PipelineViewMode } from './pipeline-stage';
import { buildPipelineFlowEdges, buildPipelineFlowNodes } from './pipeline-flow-data';
import { formatSince } from './pipeline-relative-time';

const ROLE_KEY: Record<PipelineNodeType, TranslationKey> = {
  ideas: 'personaPipeline.roleIdeator',
  script: 'personaPipeline.roleScript',
  human_approval: 'personaPipeline.roleHuman',
  generate: 'personaPipeline.roleGenerator',
  review: 'personaPipeline.roleReviewer',
  edit: 'personaPipeline.roleEditor',
  custom: 'personaPipeline.roleRunner',
  schedule: 'personaPipeline.rolePublisher',
};

const TEMPLATE_NAME_KEYS: Record<PipelineTemplateSlug, TranslationKey> = {
  default: 'personaPipeline.templateNameDefault',
  auto: 'personaPipeline.templateNameAuto',
  'review-first': 'personaPipeline.templateNameReviewFirst',
};

const ISSUE_KEY: Record<PipelineGraphIssue, TranslationKey> = {
  invalid: 'personaPipeline.issueInvalid',
  start_count: 'personaPipeline.issueStart',
  schedule_missing: 'personaPipeline.issueSchedule',
  dangling_edge: 'personaPipeline.issueDangling',
  forward_cycle: 'personaPipeline.issueForwardCycle',
  unbounded_cycle: 'personaPipeline.issueUnbounded',
  custom_label: 'personaPipeline.issueCustomLabel',
  parallel_branch: 'personaPipeline.issueParallel',
  reject_target: 'personaPipeline.issueReject',
  unreachable: 'personaPipeline.issueUnreachable',
  min_nodes: 'personaPipeline.issueMinNodes',
  orphan_node: 'personaPipeline.issueOrphan',
};

const EMPTY_PERSONAS: readonly PipelinePersonaOption[] = [];
const EMPTY_GATE_ITEMS: readonly PipelineGateItem[] = [];
const SAVED_NOW_SECONDS = 5;


function personaOptionsOf(personas: unknown): readonly PipelinePersonaOption[] {
  if (!Array.isArray(personas)) return EMPTY_PERSONAS;
  const options: PipelinePersonaOption[] = [];
  for (const persona of personas) {
    if (typeof persona !== 'object' || persona === null) continue;
    const { id, name } = persona as Record<string, unknown>;
    if (typeof id !== 'string' || typeof name !== 'string') continue;
    options.push({ id, name });
  }
  return options;
}

function unsavedBannerKey(pickedTemplate: boolean, isUnsaved: boolean): TranslationKey {
  return pickedTemplate && !isUnsaved
    ? 'personaPipeline.setupRecipePickedTemplate'
    : 'personaPipeline.setupRecipeUnsavedTemplate';
}

export function PersonaPipelineEditor({ personaId }: { personaId: string | null }) {
  const { t } = useI18n();
  const query = usePersonaPipelineQuery(personaId);
  const mutation = useSavePersonaPipelineMutation(personaId);
  const personas = usePersonasQuery();
  const options = personaOptionsOf(personas.data);
  const personaName = options.find((persona) => persona.id === personaId)?.name;

  if (personaId === null) {
    return <p className="text-sm text-muted-text" data-testid="pipeline-save-first">{t('personaPipeline.saveFirst')}</p>;
  }
  if (query.isPending) return <p className="text-sm text-muted-text">{t('personaPipeline.loading')}</p>;
  if (query.isError || query.data === undefined || !query.data.ok) {
    return <InlineFieldError className="mt-0" message={t('personaPipeline.loadError')} />;
  }
  return (
    <PipelineForm
      key={personaId}
      initial={query.data.value.graph}
      version={query.data.value.version}
      pipelineSlug={query.data.value.pipelineSlug}
      pipelineName={query.data.value.name}
      isDefault={query.data.value.isDefault}
      counts={query.data.value.counts}
      personaId={personaId}
      personaName={personaName}
      personaOptions={options}
      backHref={personaKitHref(personaId, 'identidade')}
      personaHrefFor={(id) => personaKitHref(id, 'pipeline')}
      pending={mutation.isPending}
      onSave={(input, report) => {
        mutation.mutate(input, {
          onSuccess: (saved) => report(
            saved.ok,
            saved.ok
              ? {
                version: saved.value.version ?? undefined,
                pipeline: saved.value.pipelineSlug,
                name: saved.value.name,
                isDefault: saved.value.isDefault,
              }
              : undefined,
          ),
          onError: () => report(false),
        });
      }}
    />
  );
}

function PipelineForm({
  initial,
  version,
  pipelineSlug,
  pipelineName,
  isDefault,
  counts,
  personaId,
  personaName,
  personaOptions,
  backHref,
  personaHrefFor,
  pending,
  onSave,
}: {
  initial: PersonaPipelineGraph;
  version: number | null;
  pipelineSlug: string;
  pipelineName: string;
  isDefault: boolean;
  counts: Record<string, { ready: number; claimed: number }>;
  personaId: string;
  personaName: string | undefined;
  personaOptions: readonly PipelinePersonaOption[];
  backHref: string;
  personaHrefFor: (id: string) => string;
  pending: boolean;
  onSave: (
    input: PipelineSaveInput,
    report: (
      ok: boolean,
      saved?: { version?: number; pipeline: string; name: string; isDefault: boolean },
    ) => void,
  ) => void;
}) {
  const { t } = useI18n();
  const gate = usePipelineGateQuery();
  const [graph, setGraph] = useState<PersonaPipelineGraph>(initial);
  const [pickedTemplate, setPickedTemplate] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [status, setStatus] = useState<'idle' | 'saved' | 'error'>('idle');
  const [savedVersion, setSavedVersion] = useState<number | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [viewMode, setViewMode] = useState<PipelineViewMode>('grid');
  const [fitKey, setFitKey] = useState(0);
  const [target, setTarget] = useState<PipelineSaveTarget>({ pipeline: pipelineSlug, name: pipelineName, isDefault });

  const removeNode = (id: string) => {
    setGraph((current) => removePipelineNode(current, id));
    setSelectedId((current) => (current === id ? null : current));
    setStatus('idle');
  };

  const addStep = (type: PipelineNodeType, anchorId: string | null, side: 'before' | 'after') => {
    const next = insertPipelineNode(graph, type, t(ROLE_KEY[type]), anchorId, side);
    setGraph(next);
    setSelectedId(next.nodes[next.nodes.length - 1]?.id ?? null);
    setFitKey((current) => current + 1);
    setStatus('idle');
  };
  const hasPrevious = new Set(graph.edges.filter((edge) => edge.kind === 'forward').map((edge) => edge.target));
  const parsed = parsePersonaPipelineGraph(graph);
  const gateItems = gate.data === undefined ? EMPTY_GATE_ITEMS : gate.data;
  const flowNodes = buildPipelineFlowNodes({
    graph,
    personaId,
    pipelineSlug,
    counts,
    gateItems,
    selectedId,
    pending,
    t,
    hasPrevious: (id) => hasPrevious.has(id),
    onRemove: removeNode,
    onAddBefore: (id, type) => addStep(type, id, 'before'),
    onAddAfter: (id, type) => addStep(type, id, 'after'),
    onResize: (id, size) => {
      setGraph((current) => resizePipelineNode(current, id, size));
      setStatus('idle');
    },
  });
  const flowEdges = buildPipelineFlowEdges(graph, counts, t);

  const matchedSlug = matchPipelineTemplate(graph);
  const templateSlug = matchedSlug;

  const saveWith = (nextTarget: PipelineSaveTarget) => {
    if (!parsed.ok || pending) return;
    setStatus('idle');
    onSave({ ...nextTarget, nodes: parsed.value.nodes, edges: parsed.value.edges }, (ok, saved) => {
      if (ok && saved !== undefined) {
        if (saved.version !== undefined) setSavedVersion(saved.version);
        setTarget({ pipeline: saved.pipeline, name: saved.name, isDefault: saved.isDefault });
        setPickedTemplate(false);
      }
      if (ok) setSavedAt(Date.now());
      setStatus(ok ? 'saved' : 'error');
    });
  };

  const save = () => saveWith(target);

  const saveTemplate = () => {
    if (!parsed.ok) return;
    const matched = matchPipelineTemplate(parsed.value);
    saveWith(matched === null ? target : { ...target, pipeline: matched });
  };

  const startFromTemplate = (slug: string) => {
    const entry = (PIPELINE_TEMPLATES as Partial<Record<string, (typeof PIPELINE_TEMPLATES)[keyof typeof PIPELINE_TEMPLATES]>>)[slug];
    if (entry === undefined) return;
    setGraph(JSON.parse(JSON.stringify(entry.graph)) as PersonaPipelineGraph);
    setTarget((current) => ({ pipeline: slug, name: entry.name, isDefault: current.isDefault }));
    setPickedTemplate(true);
    setSavedAt(null);
    setSelectedId(null);
    setStatus('idle');
    setFitKey((current) => current + 1);
  };

  const currentVersion = pickedTemplate ? null : savedVersion ?? version;
  const versionLabel = currentVersion === null ? t('personaPipeline.unsaved') : t('personaPipeline.version', { version: String(currentVersion) });
  const title = personaName === undefined ? t('personaPipeline.tabPipeline') : `${t('personaPipeline.tabPipeline')} · ${personaName}`;
  const savedLabel = (seconds: number) => (seconds < SAVED_NOW_SECONDS
    ? t('personaPipeline.savedNow')
    : t('personaPipeline.savedAgo', { since: formatSince(seconds) }));

  const isUnsaved = version === null && savedVersion === null;
  const showUnsaved = isUnsaved || pickedTemplate;
  const templateLabel = matchedSlug ?? t('personaPipeline.setupRecipeCustomTemplate');

  return (
    <div data-testid="persona-pipeline">
      <div className="mb-3 flex flex-wrap items-center gap-3">
        {showUnsaved ? (
          <p data-testid="pipeline-unsaved-template" className="text-sm text-[#a8b6dc]">
            {t(unsavedBannerKey(pickedTemplate, isUnsaved), { template: templateLabel })}
          </p>
        ) : (
          <p data-testid="pipeline-template-name" className="text-sm text-[#a8b6dc]">
            {t('personaPipeline.setupRecipeCurrentTemplate', { template: templateLabel })}
          </p>
        )}
        {showUnsaved ? (
          <button
            type="button"
            data-testid="pipeline-save-template"
            disabled={pending || !parsed.ok}
            onClick={saveTemplate}
            className="rounded-full border border-[#2a3850] bg-[#0c1122]/80 px-3.5 py-1.5 text-[11px] font-semibold text-[#dbe4f6] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {t('personaPipeline.setupRecipeSaveThisTemplate')}
          </button>
        ) : null}
        <div className="flex items-center gap-2 text-[11px] font-medium text-[#a8b6dc]">
          <span>{t('personaPipeline.setupRecipeStartFromTemplate')}</span>
          <SelectField
            data-testid="pipeline-template-picker"
            aria-label={t('personaPipeline.setupRecipeStartFromTemplate')}
            disabled={pending}
            value={templateSlug}
            placeholder={t('personaPipeline.setupRecipeStartFromTemplate')}
            onValueChange={startFromTemplate}
            options={PIPELINE_TEMPLATE_SLUGS.map((slug) => ({ value: slug, label: t(TEMPLATE_NAME_KEYS[slug]) }))}
          />
        </div>
      </div>
      <PipelineStage
        title={title}
        subtitle={t('personaPipeline.pipelineSubtitle')}
        backHref={backHref}
        backLabel={t('personaPipeline.back')}
        versionLabel={versionLabel}
        saved={status === 'saved'}
        savedAt={savedAt}
        savedLabel={savedLabel}
        savedMessage={t('personaPipeline.saved')}
        saveError={status === 'error' ? t('personaPipeline.saveError') : null}
        validationOk={parsed.ok}
        validationMessage={parsed.ok ? t('personaPipeline.valid') : t(ISSUE_KEY[parsed.issue])}
        saveLabel={t('personaPipeline.save')}
        savingLabel={t('personaPipeline.saving')}
        pending={pending}
        onSave={save}
        personaSelector={(
          <PipelinePersonaChip
            currentId={personaId}
            currentName={personaName === undefined ? t('personaPipeline.tabPipeline') : personaName}
            options={personaOptions}
            label={t('personaPipeline.personaSelector')}
            hrefFor={personaHrefFor}
          />
        )}
        fullscreenLabel={t('personaPipeline.fullscreen')}
        exitFullscreenLabel={t('personaPipeline.exitFullscreen')}
        viewFreeLabel={t('personaPipeline.viewFree')}
        viewGridLabel={t('personaPipeline.viewGrid')}
        viewMode={viewMode}
        onViewModeChange={setViewMode}
        addMenu={(
          <PipelineAddMenu onPick={(type) => addStep(type, null, 'before')}>
            <button
              type="button"
              data-testid="pipeline-add-step"
              disabled={pending}
              className="inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded-full border border-[#2a3850] bg-[#0c1122]/80 px-3.5 text-[11px] font-semibold whitespace-nowrap text-[#dbe4f6] transition-colors hover:border-[#60a5fa] hover:text-[#f8fafc] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Plus className="size-3.5" aria-hidden />
              {t('personaPipeline.addNew')}
            </button>
          </PipelineAddMenu>
        )}
        legendDirect={t('personaPipeline.legendDirect')}
        legendDrive={t('personaPipeline.legendDrive')}
      >
        <PipelineCanvas
          fitKey={fitKey}
          showGrid={viewMode === 'grid'}
          configOpen={selectedId !== null}
          onRemoveNode={removeNode}
          nodes={flowNodes}
          edges={flowEdges}
          disabled={pending}
          zoomInLabel={t('personaPipeline.zoomIn')}
          zoomOutLabel={t('personaPipeline.zoomOut')}
          onSelect={setSelectedId}
          onConnect={(source, target) => {
            setGraph((current) => connectPipelineNodes(current, source, target));
            setStatus('idle');
          }}
          onMove={(id, position) => {
            setGraph((current) => movePipelineNode(current, id, position));
            setStatus('idle');
          }}
          onRemoveEdge={(id) => {
            setGraph((current) => removePipelineEdge(current, id));
            setStatus('idle');
          }}
        />
        {selectedId !== null ? (
          <PipelineConfigPanel
            graph={graph}
            selectedId={selectedId}
            counts={counts}
            disabled={pending}
            personaId={personaId}
            personaName={personaName === undefined ? personaId : personaName}
            pipelineSlug={target.pipeline}
            templateSlug={templateSlug}
            onChange={(id, patch) => {
              setGraph((current) => updatePipelineNode(current, id, patch));
              setStatus('idle');
            }}
            onRemove={removeNode}
          />
        ) : null}
      </PipelineStage>
    </div>
  );
}
