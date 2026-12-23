import '@testing-library/jest-dom/vitest';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { Position, type EdgeProps } from '@xyflow/react';

vi.mock('@xyflow/react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@xyflow/react')>()),
  BaseEdge: ({ path }: { path: string }) => <span data-testid="edge-path" data-path={path} />,
  EdgeLabelRenderer: ({ children }: { children: ReactNode }) => <>{children}</>,
  getBezierPath: () => ['M 0 0', 100, 50],
}));

import { pipelineEdgeTypes } from '../pipeline-edge';

const PipelineEdge = pipelineEdgeTypes.pipeline;

function edge(overrides: Partial<EdgeProps>): EdgeProps {
  return {
    id: 'ideas-generate',
    source: 'ideas',
    target: 'generate',
    sourceX: 0,
    sourceY: 0,
    targetX: 200,
    targetY: 0,
    sourcePosition: Position.Right,
    targetPosition: Position.Left,
    ...overrides,
  };
}

afterEach(cleanup);

describe('PipelineEdge', () => {
  it('lifts the label above a horizontal edge', () => {
    render(<PipelineEdge {...edge({ label: '2 to enter' })} />);
    expect(screen.getByText('2 to enter')).toHaveStyle({ transform: 'translate(-50%, -50%) translate(100px, 36px)' });
  });

  it('pushes the label beside a vertical edge and outlines it when selected', () => {
    render(<PipelineEdge {...edge({ label: 'upload', targetX: 0, targetY: 200, selected: true })} />);
    const label = screen.getByText('upload');
    expect(label).toHaveStyle({ transform: 'translate(-50%, -50%) translate(114px, 50px)' });
    expect(label.style.outline).toBe('1px solid var(--ring)');
  });

  it('draws only the path when the edge has no label', () => {
    const { container } = render(<PipelineEdge {...edge({})} />);
    expect(screen.getByTestId('edge-path')).toHaveAttribute('data-path', 'M 0 0');
    expect(container.querySelector('.nodrag')).toBeNull();
  });
});
