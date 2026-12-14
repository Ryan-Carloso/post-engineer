'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Background, BackgroundVariant, MiniMap, ReactFlow, type Connection, type Edge, type ReactFlowInstance } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { Minus, Plus } from 'lucide-react';
import { pipelineNodeTypes, type PipelineFlowNode } from './pipeline-flow-node';
import { pipelineEdgeTypes } from './pipeline-edge';
import { PIPELINE_NODE_HEX } from './pipeline-node-meta';

interface PipelineCanvasProps {
  nodes: PipelineFlowNode[];
  edges: Edge[];
  disabled: boolean;
  rejectLabel: string;
  zoomInLabel: string;
  zoomOutLabel: string;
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
const LABEL_FILL = '#cbd6e6';
const LABEL_BG = '#0b1322';
const FIT_PADDING = { top: 96, left: 48, right: 48, bottom: 72 };
const CONFIG_PANEL_WIDTH = 336;
const ZOOM_CONTROL =
  'grid min-h-0 w-7 place-items-center text-[#a8b6dc] transition-colors hover:bg-[#16203a] hover:text-white';

function edgeLabel(edge: Edge): { text: string | undefined; stroke: string } {
  const text = typeof edge.data?.label === 'string' ? edge.data.label : undefined;
  const sourceType = edge.data?.sourceType;
  const stroke = typeof sourceType === 'string' && sourceType in PIPELINE_NODE_HEX
    ? PIPELINE_NODE_HEX[sourceType as keyof typeof PIPELINE_NODE_HEX]
    : FORWARD_STROKE;
  return { text, stroke };
}

export function PipelineCanvas({
  nodes,
  edges,
  disabled,
  rejectLabel,
  zoomInLabel,
  zoomOutLabel,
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
    const width = selected ? 3 : 2;
    if (edge.data?.kind === 'reject') {
      return {
        ...edge,
        type: 'pipeline',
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
      type: 'pipeline',
      selected,
      label: label.text,
      style: { stroke: label.stroke, strokeWidth: width, opacity: 0.95 },
      labelStyle: { fill: LABEL_FILL, fontSize: 10.5, fontWeight: 600 },
      labelBgStyle: { fill: LABEL_BG, stroke: '#26324a', strokeWidth: 1 },
      labelBgPadding: [8, 4] as [number, number],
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
        edgeTypes={pipelineEdgeTypes}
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
        <MiniMap pannable zoomable nodeColor={(node) => { const t = node.data?.nodeType; return typeof t === 'string' && t in PIPELINE_NODE_HEX ? PIPELINE_NODE_HEX[t as keyof typeof PIPELINE_NODE_HEX] : '#2a3850'; }} maskColor="rgba(7,9,20,0.66)" style={{ width: 132, height: 88 }} />
      </ReactFlow>
      <div
        data-testid="pipeline-zoom-controls"
        className="absolute right-3 bottom-3 z-10 flex items-stretch overflow-hidden rounded-[9px] border border-[rgba(120,150,200,0.16)] bg-[rgba(10,15,28,0.85)] text-[#c3cfe2] shadow-[0_18px_40px_-24px_rgba(0,0,0,0.9)]"
      >
        <button type="button" aria-label={zoomOutLabel} title={zoomOutLabel} onClick={() => flow.current?.zoomOut({ duration: 120 })} className={ZOOM_CONTROL}>
          <Minus className="size-3.5" aria-hidden />
        </button>
        <span
          data-testid="pipeline-zoom-readout"
          className="flex min-w-12 items-center justify-center border-x border-[rgba(120,150,200,0.16)] px-1 text-[11px] font-semibold tabular-nums"
        >
          {Math.round(zoom * 100)}%
        </span>
        <button type="button" aria-label={zoomInLabel} title={zoomInLabel} onClick={() => flow.current?.zoomIn({ duration: 120 })} className={ZOOM_CONTROL}>
          <Plus className="size-3.5" aria-hidden />
        </button>
      </div>
    </div>
  );
}
