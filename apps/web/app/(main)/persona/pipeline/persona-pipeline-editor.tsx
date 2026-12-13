'use client';

import { useState } from 'react';
import { Plus } from 'lucide-react';
import {
  PIPELINE_DEFAULT_MAX_LOOPS,
  PIPELINE_NODE_TYPES,
  parsePersonaPipelineGraph,
  type PersonaPipelineGraph,
  type PipelineGraphIssue,
  type PipelineNodeType,
} from '@/lib/contracts/persona-pipeline';
import { useI18n } from '@/lib/i18n/provider';
import type { TranslationKey } from '@/lib/i18n';
import { usePersonasQuery } from '@/lib/api';
import { usePipelineGateQuery } from '@/lib/pipeline-gate';
import { usePersonaPipelineQuery, useSavePersonaPipelineMutation } from '@/lib/persona-pipeline-api';
import { connectPipelineNodes, insertPipelineNode, movePipelineNode, removePipelineEdge, removePipelineNode, setPipelineRejectTarget, updatePipelineNode } from '@/lib/persona-pipeline-edit';
import { PipelineCanvas } from './pipeline-canvas';
import { PipelineConfigPanel } from './pipeline-config-panel';
import { PipelineAddMenu } from './pipeline-add-menu';
import { PipelineStage, type PipelineViewMode } from './pipeline-stage';
import type { PipelinePaletteItem } from './pipeline-palette';
import { buildPipelineFlowEdges, buildPipelineFlowNodes } from './pipeline-flow-data';
import { PIPELINE_NODE_LABEL } from './pipeline-node-meta';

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
};

type Translate = (key: TranslationKey, vars?: Record<string, string | number>) => string;

function paletteItemsFor(t: Translate): PipelinePaletteItem[] {
  return PIPELINE_NODE_TYPES.map((type) => ({
    type,
    label: type === 'human_approval'
      ? `${t('personaPipeline.gate')} · ${t('personaPipeline.gateApprove')}`
      : t(PIPELINE_NODE_LABEL[type]),
  }));
}

export function PersonaPipelineEditor({ personaId }: { personaId: string | null }) {
  const { t } = useI18n();
  const query = usePersonaPipelineQuery(personaId);
  const mutation = useSavePersonaPipelineMutation(personaId);
  const personas = usePersonasQuery();
  const personaName = Array.isArray(personas.data)
    ? personas.data.find((persona) => persona.id === personaId)?.name
    : undefined;

  if (personaId === null) {
    return <p className="text-sm text-muted-text" data-testid="pipeline-save-first">{t('personaPipeline.saveFirst')}</p>;
  }
  if (query.isPending) return <p className="text-sm text-muted-text">{t('personaPipeline.loading')}</p>;
  if (query.isError || query.data === undefined || !query.data.ok) {
    return <p className="text-sm text-destructive" role="alert">{t('personaPipeline.loadError')}</p>;
  }
  return (
    <PipelineForm
      key={personaId}
      initial={query.data.value.graph}
      version={query.data.value.version}
      counts={query.data.value.counts}
      personaName={personaName}
      pending={mutation.isPending}
      onSave={(next, report) => {
        mutation.mutate(next, {
          onSuccess: (saved) => report(saved.ok, saved.ok ? saved.value.version ?? undefined : undefined),
          onError: () => report(false),
        });
      }}
    />
  );
}

function PipelineForm({
  initial,
  version,
  counts,
  personaName,
  pending,
  onSave,
}: {
  initial: PersonaPipelineGraph;
  version: number | null;
  counts: Record<string, { ready: number; claimed: number }>;
  personaName: string | undefined;
  pending: boolean;
  onSave: (graph: PersonaPipelineGraph, report: (ok: boolean, savedVersion?: number) => void) => void;
}) {
  const { t } = useI18n();
  const gate = usePipelineGateQuery();
  const [graph, setGraph] = useState<PersonaPipelineGraph>(initial);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [status, setStatus] = useState<'idle' | 'saved' | 'error'>('idle');
  const [savedVersion, setSavedVersion] = useState<number | null>(null);
  const [viewMode, setViewMode] = useState<PipelineViewMode>('grid');
  const [fitKey, setFitKey] = useState(0);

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
  const flowNodes = buildPipelineFlowNodes({
    graph,
    counts,
    selectedId,
    pending,
    t,
    hasPrevious: (id) => hasPrevious.has(id),
    onRemove: removeNode,
    onAddBefore: (id, type) => addStep(type, id, 'before'),
    onAddAfter: (id, type) => addStep(type, id, 'after'),
  });
  const flowEdges = buildPipelineFlowEdges(graph, counts, t);

  const save = () => {
    if (!parsed.ok || pending) return;
    setStatus('idle');
    onSave(parsed.value, (ok, nextVersion) => {
      if (ok && nextVersion !== undefined) setSavedVersion(nextVersion);
      setStatus(ok ? 'saved' : 'error');
    });
  };

  const currentVersion = savedVersion ?? version;
  const versionLabel = currentVersion === null ? t('personaPipeline.unsaved') : t('personaPipeline.version', { version: String(currentVersion) });
  const title = personaName === undefined ? t('personaPipeline.tabPipeline') : `${t('personaPipeline.tabPipeline')} · ${personaName}`;

  return (
    <div data-testid="persona-pipeline">
      <PipelineStage
        title={title}
        subtitle={t('personaPipeline.pipelineSubtitle')}
        versionLabel={versionLabel}
        saved={status === 'saved'}
        savedLabel={t('personaPipeline.savedStatus')}
        savedMessage={t('personaPipeline.saved')}
        saveError={status === 'error' ? t('personaPipeline.saveError') : null}
        validationOk={parsed.ok}
        validationMessage={parsed.ok ? t('personaPipeline.valid') : t(ISSUE_KEY[parsed.issue])}
        saveLabel={t('personaPipeline.save')}
        savingLabel={t('personaPipeline.saving')}
        pending={pending}
        onSave={save}
        approvalsTitle={t('personaPipeline.approvalsTitle')}
        approvalsLabel={t('personaPipeline.approvalsPill', { count: String(gate.data?.length ?? 0) })}
        fullscreenLabel={t('personaPipeline.fullscreen')}
        exitFullscreenLabel={t('personaPipeline.exitFullscreen')}
        viewFreeLabel={t('personaPipeline.viewFree')}
        viewGridLabel={t('personaPipeline.viewGrid')}
        viewMode={viewMode}
        onViewModeChange={setViewMode}
        paletteTitle={t('personaPipeline.addToCanvas')}
        paletteHint={t('personaPipeline.paletteHint')}
        paletteGroupLabel={t('personaPipeline.paletteGroupLabel')}
        paletteItems={paletteItemsFor(t)}
        onAdd={(type) => addStep(type, null, 'before')}
        addMenu={(
          <PipelineAddMenu onPick={(type) => addStep(type, null, 'before')}>
            <button
              type="button"
              data-testid="pipeline-add-step"
              disabled={pending}
              className="inline-flex min-h-8 items-center gap-1.5 rounded-full border border-[#2a3850] bg-[#0c1122]/80 px-3 text-[11px] font-semibold text-[#dbe4f6] transition-colors hover:border-[#60a5fa] hover:text-[#f8fafc] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Plus className="size-3.5" aria-hidden />
              {t('personaPipeline.addStep')}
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
          rejectLabel={t('personaPipeline.rejectEdge', { count: String(PIPELINE_DEFAULT_MAX_LOOPS) })}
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
            onChange={(id, patch) => {
              setGraph((current) => updatePipelineNode(current, id, patch));
              setStatus('idle');
            }}
            onRejectTarget={(id, targetId) => {
              setGraph((current) => setPipelineRejectTarget(current, id, targetId));
              setStatus('idle');
            }}
            onRemove={removeNode}
          />
        ) : null}
      </PipelineStage>
    </div>
  );
}
