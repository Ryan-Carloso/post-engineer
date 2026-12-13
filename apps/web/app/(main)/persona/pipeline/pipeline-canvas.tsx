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
  showGrid?: boolean;
  configOpen?: boolean;
  toolbar?: ReactNode;
  onSelect: (id: string | null) => void;
  onRemoveNode: (id: string) => void;
  onConnect: (source: string, target: string) => void;
  onMove: (id: string, position: { x: number; y: number }) => void;
  onRemoveEdge: (id: string) => void;
}

const FORWARD_STROKE = '#3f6fb5';
const REJECT_STROKE = '#f87171';
const FLOW_LABEL = '#6ee7aa';
const ENTER_LABEL = '#8cb4ff';
const LABEL_BG = '#0c1122';
const FIT_PADDING = { top: 96, left: 208, right: 32, bottom: 72 };
const CONFIG_PANEL_WIDTH = 336;

function edgeLabel(edge: Edge): { text: string | undefined; fill: string } {
  const text = typeof edge.data?.label === 'string' ? edge.data.label : undefined;
  const fill = edge.data?.tone === 'flow' ? FLOW_LABEL : ENTER_LABEL;
  return { text, fill };
}

export function PipelineCanvas({
  nodes,
  edges,
  disabled,
  rejectLabel,
  fitKey = 0,
  showGrid = true,
  configOpen = false,
  toolbar,
  onSelect,
  onRemoveNode,
  onConnect,
  onMove,
  onRemoveEdge,
}: PipelineCanvasProps) {
  const flow = useRef<ReactFlowInstance<PipelineFlowNode, Edge> | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const lastFitKey = useRef(0);
  useEffect(() => {
    if (fitKey === 0 || fitKey === lastFitKey.current) return;
    lastFitKey.current = fitKey;
    const padding = { ...FIT_PADDING, right: configOpen ? CONFIG_PANEL_WIDTH : FIT_PADDING.right };
    const frame = requestAnimationFrame(() => void flow.current?.fitView({ duration: 200, padding }));
    return () => cancelAnimationFrame(frame);
  }, [fitKey, configOpen]);
  const styled: Edge[] = edges.map((edge) => {
    const selected = edge.id === selectedEdgeId;
    const width = selected ? 3 : 1.5;
    if (edge.data?.kind === 'reject') {
      return {
        ...edge,
        selected,
        label: rejectLabel,
        style: { stroke: REJECT_STROKE, strokeDasharray: '6 4', strokeWidth: width },
        labelStyle: { fill: REJECT_STROKE, fontSize: 11, fontWeight: 600 },
        labelBgStyle: { fill: LABEL_BG, stroke: '#5b2a2a', strokeWidth: 1 },
        labelBgPadding: [6, 4] as [number, number],
        labelBgBorderRadius: 999,
      };
    }
    const label = edgeLabel(edge);
    return {
      ...edge,
      selected,
      label: label.text,
      style: { stroke: FORWARD_STROKE, strokeWidth: width },
      labelStyle: { fill: label.fill, fontSize: 11, fontWeight: 600 },
      labelBgStyle: { fill: LABEL_BG, stroke: '#2a3850', strokeWidth: 1 },
      labelBgPadding: [6, 4] as [number, number],
      labelBgBorderRadius: 999,
    };
  });
  return (
    <div className="relative size-full" data-testid="pipeline-canvas">
      {toolbar ? <div className="absolute top-3 left-3 z-10">{toolbar}</div> : null}
      <ReactFlow
        nodes={nodes}
        edges={styled}
        nodeTypes={pipelineNodeTypes}
        fitView
        fitViewOptions={{ padding: { ...FIT_PADDING, right: configOpen ? CONFIG_PANEL_WIDTH : FIT_PADDING.right } }}
        minZoom={0.25}
        snapToGrid={showGrid}
        snapGrid={[18, 18]}
        nodesDraggable={!disabled}
        nodesConnectable={!disabled}
        elementsSelectable={!disabled}
        deleteKeyCode={disabled ? null : ['Backspace', 'Delete']}
        onInit={(instance) => {
          flow.current = instance;
        }}
        onMove={(_event, viewport) => setZoom(viewport.zoom)}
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
        {showGrid ? <Background variant={BackgroundVariant.Dots} gap={18} size={1} color="#16204a" /> : null}
        <Controls showInteractive={false} />
        <MiniMap pannable zoomable nodeColor="#2a3850" maskColor="rgba(7,9,20,0.66)" style={{ width: 132, height: 88 }} />
      </ReactFlow>
      <div
        data-testid="pipeline-zoom-readout"
        className="pointer-events-none absolute right-4 bottom-16 z-10 rounded-full border border-[#2a3850] bg-[#0c1122]/85 px-2.5 py-1 text-[10px] font-semibold text-[#a8b6dc] tabular-nums"
      >
        {Math.round(zoom * 100)}%
      </div>
    </div>
  );
}
