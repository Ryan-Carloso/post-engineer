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
    background: '#0b1322',
    border: '1px solid #26324a',
    color: '#cbd6e6',
    borderRadius: 999,
    padding: '3px 8px',
    fontSize: 10.5,
    fontWeight: 600,
    lineHeight: 1.35,
    whiteSpace: 'nowrap',
    maxWidth: 190,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    pointerEvents: 'none',
    ...(selected ? { outline: '1px solid #60a5fa' } : {}),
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
            className="nodrag nopan"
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
