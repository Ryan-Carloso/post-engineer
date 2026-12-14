import '@testing-library/jest-dom/vitest';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { Edge } from '@xyflow/react';
import { PipelineCanvas } from '../pipeline-canvas';
import { pipelineNodeTypes, type PipelineFlowNode } from '../pipeline-flow-node';

interface CapturedFlow {
  edges: Edge[];
  nodesDraggable: boolean;
  snapToGrid: boolean;
  snapGrid: [number, number];
  onInit: (instance: unknown) => void;
  onConnect: (connection: { source: string | null; target: string | null }) => void;
  onNodeClick: (event: unknown, node: { id: string }) => void;
  onMove: (event: unknown, viewport: { x: number; y: number; zoom: number }) => void;
}

const captured = vi.hoisted(() => ({ current: null as CapturedFlow | null }));

vi.mock('@xyflow/react', () => ({
  ReactFlow: (props: CapturedFlow & { children?: ReactNode }) => {
    captured.current = props;
    return <div data-testid="flow">{props.children}</div>;
  },
  Background: ({ gap, size }: { gap: number; size: number }) => <div data-testid="pipeline-dots" data-gap={gap} data-size={size} />,
  MiniMap: () => <div data-testid="pipeline-minimap" />,
  Handle: () => null,
  NodeResizeControl: () => null,
  BaseEdge: () => null,
  EdgeLabelRenderer: ({ children }: { children?: ReactNode }) => <>{children}</>,
  getBezierPath: () => ['', 0, 0],
  Position: { Left: 'left', Right: 'right' },
  BackgroundVariant: { Dots: 'dots' },
}));

const nodes: PipelineFlowNode[] = [{
  id: 'ideas',
  type: 'pipeline',
  position: { x: 0, y: 0 },
  data: { nodeType: 'ideas', title: 'Ideas', botRole: 'Ideator', readyLabel: '0 ready', claimedLabel: '0 claimed', claimed: 0 },
}];

function canvasProps(overrides: Partial<Parameters<typeof PipelineCanvas>[0]> = {}) {
  return {
    nodes,
    edges: [] as Edge[],
    disabled: false,
    rejectLabel: 'reject',
    zoomInLabel: 'Zoom in',
    zoomOutLabel: 'Zoom out',
    onSelect: vi.fn(),
    onConnect: vi.fn(),
    onMove: vi.fn(),
    onRemoveEdge: vi.fn(),
    onRemoveNode: vi.fn(),
    ...overrides,
  };
}

describe('PipelineCanvas', () => {
  it('paints reject edges in red, forward edges in blue and ignores a disabled drop', () => {
    const onConnect = vi.fn();
    const onSelect = vi.fn();
    const edges: Edge[] = [
      { id: 'forward', source: 'ideas', target: 'edit', data: { kind: 'forward', label: 'flows →', tone: 'flow', sourceType: 'ideas' } },
      { id: 'reject', source: 'approve', target: 'edit', data: { kind: 'reject' } },
    ];
    const props = canvasProps({ edges, onSelect, onConnect });
    const { rerender } = render(<PipelineCanvas {...props} />);
    const flow = captured.current;
    if (flow === null) throw new Error('canvas did not render');
    expect(flow.nodesDraggable).toBe(true);
    expect(flow.edges[0]).toMatchObject({
      label: 'flows →',
      style: { stroke: '#60a5fa' },
      labelStyle: { fill: '#cbd6e6' },
      labelBgStyle: { fill: '#0b1322' },
    });
    expect(flow.edges[1]).toMatchObject({
      label: 'reject',
      style: { stroke: '#f87171', strokeDasharray: '6 4' },
      labelStyle: { fill: '#f87171', fontSize: 11 },
    });
    expect(screen.getByTestId('pipeline-dots')).toHaveAttribute('data-gap', '18');
    expect(screen.getByTestId('pipeline-dots')).toHaveAttribute('data-size', '1');
    flow.onNodeClick({}, { id: 'ideas' });
    expect(onSelect).toHaveBeenCalledWith('ideas');
    flow.onConnect({ source: null, target: 'edit' });
    flow.onConnect({ source: 'ideas', target: 'edit' });
    expect(onConnect).toHaveBeenCalledTimes(1);
    expect(onConnect).toHaveBeenCalledWith('ideas', 'edit');

    rerender(<PipelineCanvas {...props} disabled />);
    expect(captured.current?.nodesDraggable).toBe(false);
    captured.current?.onConnect({ source: 'ideas', target: 'edit' });
    expect(onConnect).toHaveBeenCalledTimes(1);
  });

  it('labels a forward edge with the ready count in blue', () => {
    const edges: Edge[] = [
      { id: 'forward', source: 'ideas', target: 'edit', data: { kind: 'forward', label: '3 entram', tone: 'enter' } },
    ];
    render(<PipelineCanvas {...canvasProps({ edges })} />);
    const flow = captured.current;
    if (flow === null) throw new Error('canvas did not render');
    expect(flow.edges[0]).toMatchObject({ label: '3 entram', labelStyle: { fill: '#cbd6e6' } });
  });

  it('toggles the dot grid and snap with the grid mode', () => {
    const { rerender } = render(<PipelineCanvas {...canvasProps({ showGrid: true })} />);
    expect(screen.getByTestId('pipeline-dots')).toBeInTheDocument();
    expect(captured.current?.snapToGrid).toBe(true);
    expect(captured.current?.snapGrid).toEqual([18, 18]);

    rerender(<PipelineCanvas {...canvasProps({ showGrid: false })} />);
    expect(screen.queryByTestId('pipeline-dots')).toBeNull();
    expect(captured.current?.snapToGrid).toBe(false);
  });

  it('reports the zoom percentage and zooms the flow from the single control bar', () => {
    render(<PipelineCanvas {...canvasProps()} />);
    const instance = { zoomIn: vi.fn(), zoomOut: vi.fn() };
    act(() => captured.current?.onInit(instance));
    const bar = screen.getByTestId('pipeline-zoom-controls');
    expect(bar).toContainElement(screen.getByTestId('pipeline-zoom-readout'));
    expect(screen.getByTestId('pipeline-zoom-readout')).toHaveTextContent('100%');
    act(() => captured.current?.onMove({}, { x: 0, y: 0, zoom: 0.5 }));
    expect(screen.getByTestId('pipeline-zoom-readout')).toHaveTextContent('50%');
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
    expect(instance.zoomIn).toHaveBeenCalledTimes(1);
    expect(instance.zoomOut).toHaveBeenCalledTimes(1);
  });

  it('keeps a single zoom control bar instead of a second percentage overlay', () => {
    render(<PipelineCanvas {...canvasProps()} />);
    expect(screen.getAllByTestId('pipeline-zoom-readout')).toHaveLength(1);
    expect(screen.getByTestId('pipeline-zoom-controls')).toBeInTheDocument();
  });

  it('deletes through the editor and cancels the flow own deletion', async () => {
    const onRemoveNode = vi.fn();
    const onRemoveEdge = vi.fn();
    render(<PipelineCanvas {...canvasProps({ nodes: [], onRemoveNode, onRemoveEdge })} />);
    const flow = captured.current as unknown as {
      onBeforeDelete: (removed: { nodes: Array<{ id: string }>; edges: Array<{ id: string }> }) => Promise<boolean>;
    };
    await expect(flow.onBeforeDelete({ nodes: [{ id: 'edit' }], edges: [{ id: 'generate-edit' }] })).resolves.toBe(false);
    expect(onRemoveNode).toHaveBeenCalledWith('edit');
    expect(onRemoveEdge).not.toHaveBeenCalled();
    await flow.onBeforeDelete({ nodes: [], edges: [{ id: 'generate-edit' }] });
    expect(onRemoveEdge).toHaveBeenCalledWith('generate-edit');
  });

  it('registers the flow card for the pipeline node type', () => {
    expect(pipelineNodeTypes.pipeline).toBeTypeOf('function');
  });
});
