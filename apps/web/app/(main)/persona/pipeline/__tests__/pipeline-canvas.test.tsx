import '@testing-library/jest-dom/vitest';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { Edge } from '@xyflow/react';
import { PipelineCanvas } from '../pipeline-canvas';
import { pipelineNodeTypes, type PipelineFlowNode } from '../pipeline-flow-node';

interface CapturedFlow {
  edges: Edge[];
  nodesDraggable: boolean;
  onConnect: (connection: { source: string | null; target: string | null }) => void;
  onNodeClick: (event: unknown, node: { id: string }) => void;
}

const captured = vi.hoisted(() => ({ current: null as CapturedFlow | null }));

vi.mock('@xyflow/react', () => ({
  ReactFlow: (props: CapturedFlow & { children?: ReactNode }) => {
    captured.current = props;
    return <div data-testid="flow">{props.children}</div>;
  },
  Background: ({ gap, size }: { gap: number; size: number }) => <div data-testid="pipeline-dots" data-gap={gap} data-size={size} />,
  Controls: ({ showInteractive }: { showInteractive: boolean }) => <div data-testid="pipeline-controls" data-interactive={String(showInteractive)} />,
  MiniMap: () => <div data-testid="pipeline-minimap" />,
  Handle: () => null,
  Position: { Left: 'left', Right: 'right' },
  BackgroundVariant: { Dots: 'dots' },
}));

const nodes: PipelineFlowNode[] = [{
  id: 'ideas',
  type: 'pipeline',
  position: { x: 0, y: 0 },
  data: { nodeType: 'ideas', title: 'Ideas', botRole: 'Ideator', readyLabel: '0 ready', claimedLabel: '0 claimed', claimed: 0 },
}];

describe('PipelineCanvas', () => {
  it('paints reject edges in the destructive color and ignores a disabled drop', () => {
    const onAdd = vi.fn();
    const onConnect = vi.fn();
    const onSelect = vi.fn();
    const edges: Edge[] = [
      { id: 'forward', source: 'ideas', target: 'edit', data: { kind: 'forward' } },
      { id: 'reject', source: 'approve', target: 'edit', data: { kind: 'reject' } },
    ];
    const { rerender } = render(
      <PipelineCanvas nodes={nodes} edges={edges} disabled={false} rejectLabel="reject + comment" onSelect={onSelect} onConnect={onConnect} onAdd={onAdd} onMove={vi.fn()} onRemoveEdge={vi.fn()} onRemoveNode={vi.fn()} />,
    );
    const flow = captured.current;
    if (flow === null) throw new Error('canvas did not render');
    expect(flow.nodesDraggable).toBe(true);
    expect(flow.edges[0]).toMatchObject({ style: { stroke: 'var(--muted-text)' } });
    expect(flow.edges[1]).toMatchObject({
      label: 'reject + comment',
      style: { stroke: 'var(--destructive)', strokeDasharray: '6 4' },
      labelStyle: { fill: 'var(--destructive)', fontSize: 11 },
    });
    expect(screen.getByTestId('pipeline-dots')).toHaveAttribute('data-gap', '18');
    expect(screen.getByTestId('pipeline-controls')).toHaveAttribute('data-interactive', 'false');
    flow.onNodeClick({}, { id: 'ideas' });
    expect(onSelect).toHaveBeenCalledWith('ideas');
    flow.onConnect({ source: null, target: 'edit' });
    flow.onConnect({ source: 'ideas', target: 'edit' });
    expect(onConnect).toHaveBeenCalledTimes(1);
    expect(onConnect).toHaveBeenCalledWith('ideas', 'edit');

    fireEvent.drop(screen.getByTestId('pipeline-canvas'), { dataTransfer: { getData: () => 'script' } });
    expect(onAdd).toHaveBeenCalledWith('script');
    fireEvent.drop(screen.getByTestId('pipeline-canvas'), { dataTransfer: { getData: () => 'nope' } });
    expect(onAdd).toHaveBeenCalledTimes(1);

    rerender(
      <PipelineCanvas nodes={nodes} edges={edges} disabled rejectLabel="reject + comment" onSelect={onSelect} onConnect={onConnect} onAdd={onAdd} onMove={vi.fn()} onRemoveEdge={vi.fn()} onRemoveNode={vi.fn()} />,
    );
    expect(captured.current?.nodesDraggable).toBe(false);
    fireEvent.dragOver(screen.getByTestId('pipeline-canvas'));
    fireEvent.drop(screen.getByTestId('pipeline-canvas'), { dataTransfer: { getData: () => 'edit' } });
    expect(onAdd).toHaveBeenCalledTimes(1);
    captured.current?.onConnect({ source: 'ideas', target: 'edit' });
    expect(onConnect).toHaveBeenCalledTimes(1);
  });

  it('deletes through the editor and cancels the flow own deletion', async () => {
    const onRemoveNode = vi.fn();
    const onRemoveEdge = vi.fn();
    render(
      <PipelineCanvas nodes={[]} edges={[]} disabled={false} rejectLabel="reject" onSelect={vi.fn()} onConnect={vi.fn()} onAdd={vi.fn()} onMove={vi.fn()} onRemoveEdge={onRemoveEdge} onRemoveNode={onRemoveNode} />,
    );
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
