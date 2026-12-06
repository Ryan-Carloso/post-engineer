'use client';

import { Background, BackgroundVariant, Controls, MiniMap, ReactFlow, type Connection, type Edge } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { PIPELINE_NODE_TYPES, type PipelineNodeType } from '@/lib/contracts/persona-pipeline';
import { pipelineNodeTypes, type PipelineFlowNode } from './pipeline-flow-node';

const DRAG_TYPE = 'application/pipeline-node';

function isNodeType(value: string): value is PipelineNodeType {
  return (PIPELINE_NODE_TYPES as readonly string[]).includes(value);
}

interface PipelineCanvasProps {
  nodes: PipelineFlowNode[];
  edges: Edge[];
  disabled: boolean;
  rejectLabel: string;
  onSelect: (id: string) => void;
  onConnect: (source: string, target: string) => void;
  onAdd: (type: PipelineNodeType) => void;
}

export function PipelineCanvas({ nodes, edges, disabled, rejectLabel, onSelect, onConnect, onAdd }: PipelineCanvasProps) {
  const styled = edges.map((edge) =>
    edge.data?.kind === 'reject'
      ? { ...edge, label: rejectLabel, style: { stroke: 'var(--destructive)', strokeDasharray: '6 4' }, labelStyle: { fill: 'var(--destructive)', fontSize: 11 } }
      : { ...edge, style: { stroke: 'var(--muted-text)' } },
  );
  return (
    <div
      className="h-160 w-full shrink-0 rounded-2xl border border-line bg-surface lg:w-auto lg:min-w-0 lg:flex-1"
      data-testid="pipeline-canvas"
      onDragOver={(event) => {
        if (disabled) return;
        event.preventDefault();
      }}
      onDrop={(event) => {
        if (disabled) return;
        event.preventDefault();
        const type = event.dataTransfer.getData(DRAG_TYPE);
        if (isNodeType(type)) onAdd(type);
      }}
    >
      <ReactFlow
        nodes={nodes}
        edges={styled}
        nodeTypes={pipelineNodeTypes}
        fitView
        nodesDraggable={!disabled}
        nodesConnectable={!disabled}
        elementsSelectable={!disabled}
        onNodeClick={(_event, node) => onSelect(node.id)}
        onConnect={(connection: Connection) => {
          if (disabled || connection.source === null || connection.target === null) return;
          onConnect(connection.source, connection.target);
        }}
        proOptions={{ hideAttribution: true }}
      >
        <Background variant={BackgroundVariant.Dots} gap={18} size={1} />
        <Controls showInteractive={false} />
        <MiniMap pannable zoomable />
      </ReactFlow>
    </div>
  );
}

export { DRAG_TYPE };
