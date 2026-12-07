'use client';

import { useEffect, useRef, useState } from 'react';
import { Background, BackgroundVariant, Controls, MiniMap, ReactFlow, type Connection, type Edge, type ReactFlowInstance } from '@xyflow/react';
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
  fitKey?: number;
  onSelect: (id: string | null) => void;
  onRemoveNode: (id: string) => void;
  onConnect: (source: string, target: string) => void;
  onAdd: (type: PipelineNodeType, position?: { x: number; y: number }) => void;
  onMove: (id: string, position: { x: number; y: number }) => void;
  onRemoveEdge: (id: string) => void;
}

export function PipelineCanvas({ nodes, edges, disabled, rejectLabel, fitKey = 0, onSelect, onRemoveNode, onConnect, onAdd, onMove, onRemoveEdge }: PipelineCanvasProps) {
  const flow = useRef<ReactFlowInstance<PipelineFlowNode, Edge> | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  useEffect(() => {
    if (fitKey === 0) return;
    const frame = requestAnimationFrame(() => void flow.current?.fitView({ duration: 200 }));
    return () => cancelAnimationFrame(frame);
  }, [fitKey]);
  const styled: Edge[] = edges.map((edge) => {
    const selected = edge.id === selectedEdgeId;
    const width = selected ? 3 : 1.5;
    return edge.data?.kind === 'reject'
      ? { ...edge, selected, label: rejectLabel, style: { stroke: 'var(--destructive)', strokeDasharray: '6 4', strokeWidth: width }, labelStyle: { fill: 'var(--destructive)', fontSize: 11 } }
      : { ...edge, selected, style: { stroke: 'var(--muted-text)', strokeWidth: width } };
  });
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
        if (!isNodeType(type)) return;
        if (flow.current === null) onAdd(type);
        else onAdd(type, flow.current.screenToFlowPosition({ x: event.clientX, y: event.clientY }));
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
        deleteKeyCode={disabled ? null : ['Backspace', 'Delete']}
        onInit={(instance) => {
          flow.current = instance;
        }}
        onNodesChange={(changes) => {
          for (const change of changes) {
            if (!disabled && change.type === 'position' && change.position) onMove(change.id, change.position);
          }
        }}
        onEdgesChange={(changes) => {
          for (const change of changes) {
            if (change.type === 'select') setSelectedEdgeId(change.selected ? change.id : null);
          }
        }}
        onBeforeDelete={async ({ nodes: removedNodes, edges: removedEdges }) => {
          if (!disabled) {
            for (const node of removedNodes) onRemoveNode(node.id);
            if (removedNodes.length === 0) for (const edge of removedEdges) onRemoveEdge(edge.id);
          }
          return false;
        }}
        onPaneClick={() => onSelect(null)}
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
