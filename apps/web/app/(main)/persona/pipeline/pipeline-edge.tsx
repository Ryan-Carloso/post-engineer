'use client';

import type { CSSProperties } from 'react';
import { BaseEdge, EdgeLabelRenderer, getBezierPath, type EdgeProps } from '@xyflow/react';

const LABEL_LIFT_PX = 14;

function labelOffset(horizontal: boolean): { x: number; y: number } {
  return horizontal ? { x: 0, y: -LABEL_LIFT_PX } : { x: LABEL_LIFT_PX, y: 0 };
}

function labelStyle(selected: boolean | undefined): CSSProperties {
  return {
    position: 'absolute',
    pointerEvents: 'none',
    ...(selected ? { outline: '1px solid var(--ring)' } : {}),
  };
}

function PipelineEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  label,
  style,
  selected,
}: EdgeProps) {
  const [bezierPath, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  });
  const horizontal = Math.abs(targetX - sourceX) >= Math.abs(targetY - sourceY);
  const offset = labelOffset(horizontal);
  return (
    <>
      <BaseEdge id={id} path={bezierPath} style={style} />
      {label === undefined || label === null ? null : (
        <EdgeLabelRenderer>
          <div
            className="nodrag nopan max-w-48 overflow-hidden rounded-full border border-border bg-popover px-2 py-0.5 text-xxs font-semibold text-ellipsis whitespace-nowrap text-ink-soft"
            style={{
              ...labelStyle(selected),
              transform: `translate(-50%, -50%) translate(${labelX + offset.x}px, ${labelY + offset.y}px)`,
            }}
          >
            {label}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

export const pipelineEdgeTypes = { pipeline: PipelineEdge };
