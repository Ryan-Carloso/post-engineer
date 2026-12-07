'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Background, BackgroundVariant, Controls, MiniMap, ReactFlow, type Connection, type Edge, type ReactFlowInstance } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { pipelineNodeTypes, type PipelineFlowNode } from './pipeline-flow-node';

interface PipelineCanvasProps {
  nodes: PipelineFlowNode[];
  edges: Edge[];
  disabled: boolean;
  rejectLabel: string;
  fitKey?: number;
  toolbar?: ReactNode;
  onSelect: (id: string | null) => void;
  onRemoveNode: (id: string) => void;
  onConnect: (source: string, target: string) => void;
  onMove: (id: string, position: { x: number; y: number }) => void;
  onRemoveEdge: (id: string) => void;
}

export function PipelineCanvas({ nodes, edges, disabled, rejectLabel, fitKey = 0, toolbar, onSelect, onRemoveNode, onConnect, onMove, onRemoveEdge }: PipelineCanvasProps) {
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
      className="relative h-160 w-full shrink-0 rounded-2xl border border-line bg-surface lg:w-auto lg:min-w-0 lg:flex-1"
      data-testid="pipeline-canvas"
    >
      {toolbar ? <div className="absolute top-3 left-3 z-10">{toolbar}</div> : null}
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
