import type {
  PersonaPipelineGraph,
  PipelineNode,
  PipelineNodeConfig,
  PipelineNodeType,
} from './persona-pipeline-core.js';
import {
  PIPELINE_DEFAULT_CLAIM_LEASE_MINUTES,
  PIPELINE_DEFAULT_MAX_LOOPS,
  parsePersonaPipelineGraph,
} from './persona-pipeline-core.js';

interface PipelineEdgeLike {
  id: string;
  source: string;
  target: string;
  kind: 'forward' | 'reject';
}

function node(
  id: string,
  type: PipelineNodeType,
  x: number,
  y: number,
  botRole: string,
  extra: Partial<PipelineNodeConfig> = {},
): PipelineNode {
  return {
    id,
    type,
    position: { x, y },
    config: {
      botRole,
      tool: '',
      claimLeaseMinutes: PIPELINE_DEFAULT_CLAIM_LEASE_MINUTES,
      captions: false,
      ...extra,
    },
  };
}

function forward(source: string, target: string): PipelineEdgeLike {
  return { id: `${source}-${target}`, source, target, kind: 'forward' };
}

export function defaultPersonaPipelineGraph(): PersonaPipelineGraph {
  const nodes = [
    node('ideas', 'ideas', 0, 40, 'Ideator'),
    node('approve-idea', 'human_approval', 460, 40, 'Human'),
    node('generate', 'generate', 920, 40, 'Generator'),
    node('edit', 'edit', 920, 310, 'Editor', { captions: true }),
    node('approve-cut', 'human_approval', 460, 310, 'Human', { rejectTargetId: 'edit', maxLoops: PIPELINE_DEFAULT_MAX_LOOPS }),
    node('schedule', 'schedule', 0, 310, 'Publisher'),
  ];
  const edges = [
    forward('ideas', 'approve-idea'),
    forward('approve-idea', 'generate'),
    forward('generate', 'edit'),
    forward('edit', 'approve-cut'),
    forward('approve-cut', 'schedule'),
    { id: 'approve-cut-edit-reject', source: 'approve-cut', target: 'edit', kind: 'reject' as const },
  ];
  const parsed = parsePersonaPipelineGraph({ nodes, edges });
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
}
