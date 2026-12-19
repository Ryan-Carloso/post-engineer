'use client';

import { useState } from 'react';
import { Plus } from 'lucide-react';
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
import { matchPipelineTemplate } from '@/lib/contracts/persona-pipeline-templates';
import { usePersonaPipelineQuery, useSavePersonaPipelineMutation, type PipelineSaveInput, type PipelineSaveTarget } from '@/lib/persona-pipeline-api';
import { connectPipelineNodes, insertPipelineNode, movePipelineNode, removePipelineEdge, removePipelineNode, resizePipelineNode, updatePipelineNode } from '@/lib/persona-pipeline-edit';
import { PipelineCanvas } from './pipeline-canvas';
import { PipelineConfigPanel } from './pipeline-config-panel';
import { PipelineAddMenu } from './pipeline-add-menu';
import { PipelineStage } from './pipeline-stage';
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

const EMPTY_GATE_ITEMS: readonly PipelineGateItem[] = [];
const SAVED_NOW_SECONDS = 5;


export function PersonaPipelineEditor({ personaId }: { personaId: string | null }) {
  const { t } = useI18n();
  const query = usePersonaPipelineQuery(personaId);
  const mutation = useSavePersonaPipelineMutation(personaId);
  const personas = usePersonasQuery();
  const personaName = personas.data?.find((persona) => persona.id === personaId)?.name;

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
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [status, setStatus] = useState<'idle' | 'saved' | 'error'>('idle');
  const [savedVersion, setSavedVersion] = useState<number | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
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

  const templateSlug = matchPipelineTemplate(graph);

  const saveWith = (nextTarget: PipelineSaveTarget) => {
    if (!parsed.ok || pending) return;
    setStatus('idle');
    onSave({ ...nextTarget, nodes: parsed.value.nodes, edges: parsed.value.edges }, (ok, saved) => {
      if (ok && saved !== undefined) {
        if (saved.version !== undefined) setSavedVersion(saved.version);
        setTarget({ pipeline: saved.pipeline, name: saved.name, isDefault: saved.isDefault });
      }
      if (ok) setSavedAt(Date.now());
      setStatus(ok ? 'saved' : 'error');
    });
  };

  const save = () => saveWith(target);

  const currentVersion = savedVersion ?? version;
  const versionLabel = currentVersion === null ? t('personaPipeline.unsaved') : t('personaPipeline.version', { version: String(currentVersion) });
  const savedLabel = (seconds: number) => (seconds < SAVED_NOW_SECONDS
    ? t('personaPipeline.savedNow')
    : t('personaPipeline.savedAgo', { since: formatSince(seconds) }));

  return (
    <div data-testid="persona-pipeline">
      <PipelineStage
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
        fullscreenLabel={t('personaPipeline.fullscreen')}
        exitFullscreenLabel={t('personaPipeline.exitFullscreen')}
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
      >
        <PipelineCanvas
          fitKey={fitKey}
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
