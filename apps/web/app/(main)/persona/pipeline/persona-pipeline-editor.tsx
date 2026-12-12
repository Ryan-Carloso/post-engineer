'use client';

import { useState } from 'react';
import type { Edge } from '@xyflow/react';
import { Plus } from 'lucide-react';
import {
  PIPELINE_DEFAULT_MAX_LOOPS,
  parsePersonaPipelineGraph,
  type PersonaPipelineGraph,
  type PipelineGraphIssue,
  type PipelineNodeType,
} from '@/lib/contracts/persona-pipeline';
import { useI18n } from '@/lib/i18n/provider';
import type { TranslationKey } from '@/lib/i18n';
import { usePersonaPipelineQuery, useSavePersonaPipelineMutation } from '@/lib/persona-pipeline-api';
import { connectPipelineNodes, insertPipelineNode, movePipelineNode, removePipelineEdge, removePipelineNode, setPipelineRejectTarget, updatePipelineNode } from '@/lib/persona-pipeline-edit';
import { PipelineCanvas } from './pipeline-canvas';
import { PipelineConfigPanel } from './pipeline-config-panel';
import { PipelineAddMenu } from './pipeline-add-menu';
import { PIPELINE_NODE_LABEL } from './pipeline-node-meta';
import type { PipelineFlowNode } from './pipeline-flow-node';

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

function externalLabelFor(type: PipelineNodeType, label: string): string | undefined {
  const externalLabel = type === 'review' ? label : undefined;
  return externalLabel;
}

export function PersonaPipelineEditor({ personaId }: { personaId: string | null }) {
  const { t } = useI18n();
  const query = usePersonaPipelineQuery(personaId);
  const mutation = useSavePersonaPipelineMutation(personaId);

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
      pending={mutation.isPending}
      onSave={(next, report) => {
        mutation.mutate(next, {
          onSuccess: (saved) => report(saved.ok),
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
  pending,
  onSave,
}: {
  initial: PersonaPipelineGraph;
  version: number | null;
  counts: Record<string, { ready: number; claimed: number }>;
  pending: boolean;
  onSave: (graph: PersonaPipelineGraph, report: (ok: boolean) => void) => void;
}) {
  const { t } = useI18n();
  const [graph, setGraph] = useState<PersonaPipelineGraph>(initial);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [status, setStatus] = useState<'idle' | 'saved' | 'error'>('idle');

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
  const flowNodes: PipelineFlowNode[] = graph.nodes.map((node) => ({
    id: node.id,
    type: 'pipeline',
    position: node.position,
    selected: node.id === selectedId,
    data: {
      removeLabel: t('personaPipeline.removeNode'),
      onRemove: pending ? undefined : () => removeNode(node.id),
      addBeforeLabel: t('personaPipeline.addBefore'),
      onAddBefore: !pending && (node.type === 'schedule' || !hasPrevious.has(node.id))
        ? (type: PipelineNodeType) => addStep(type, node.id, 'before')
        : undefined,
      addAfterLabel: t('personaPipeline.addAfter'),
      onAddAfter: !pending && node.type !== 'schedule' ? (type: PipelineNodeType) => addStep(type, node.id, 'after') : undefined,
      nodeType: node.type,
      title: t(PIPELINE_NODE_LABEL[node.type]),
      botRole: node.config.botRole,
      readyLabel: t('personaPipeline.ready', { count: String(counts[node.id]?.ready ?? 0) }),
      claimedLabel: t('personaPipeline.claimed', { count: String(counts[node.id]?.claimed ?? 0) }),
      claimed: counts[node.id]?.claimed ?? 0,
      externalLabel: externalLabelFor(node.type, t('personaPipeline.external')),
    },
  }));
  const flowEdges: Edge[] = graph.edges.map((edge) => ({
    id: edge.id,
    source: edge.source,
    target: edge.target,
    data: { kind: edge.kind },
  }));

  const save = () => {
    if (!parsed.ok || pending) return;
    setStatus('idle');
    onSave(parsed.value, (ok) => setStatus(ok ? 'saved' : 'error'));
  };

  return (
    <div className="space-y-4" data-testid="persona-pipeline">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-text" data-testid="pipeline-version">
          {version === null ? t('personaPipeline.unsaved') : t('personaPipeline.version', { version: String(version) })}
        </p>
        <div className="flex items-center gap-3">
          <p role="status" data-testid="pipeline-validation" className={parsed.ok ? 'text-sm text-success' : 'text-sm text-destructive'}>
            {parsed.ok ? t('personaPipeline.valid') : t(ISSUE_KEY[parsed.issue])}
          </p>
          <button
            type="button"
            data-testid="pipeline-save"
            disabled={!parsed.ok || pending}
            onClick={save}
            className="inline-flex min-h-11 items-center rounded-lg bg-ink px-4 text-sm font-semibold text-on-ink disabled:cursor-not-allowed disabled:opacity-60"
          >
            {pending ? t('personaPipeline.saving') : t('personaPipeline.save')}
          </button>
        </div>
      </div>
      {status === 'saved' ? <p role="status" data-testid="pipeline-saved" className="text-sm text-success">{t('personaPipeline.saved')}</p> : null}
      {status === 'error' ? <p role="alert" className="text-sm text-destructive">{t('personaPipeline.saveError')}</p> : null}
      <div className="flex flex-col gap-4 lg:flex-row">
        <PipelineCanvas
          fitKey={fitKey}
          toolbar={
            <PipelineAddMenu onPick={(type) => addStep(type, null, 'before')}>
              <button
                type="button"
                data-testid="pipeline-add-step"
                disabled={pending}
                className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-line bg-card px-3 text-sm font-semibold text-ink shadow-sm disabled:cursor-not-allowed disabled:opacity-60"
              >
                <Plus className="size-4" aria-hidden />
                {t('personaPipeline.addStep')}
              </button>
            </PipelineAddMenu>
          }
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
      </div>
    </div>
  );
}
