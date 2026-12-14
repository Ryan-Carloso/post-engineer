'use client';

import { BaseEdge, EdgeLabelRenderer, getBezierPath, type EdgeProps } from '@xyflow/react';

const LABEL_LIFT_PX = 14;

export function PipelineEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  label,
  style,
  data,
  selected,
}: EdgeProps) {
  const reject = data?.kind === 'reject';
  const lift = reject ? 34 : 0;
  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY: sourceY + lift,
    sourcePosition,
    targetX,
    targetY: targetY + lift,
    targetPosition,
  });
  const horizontal = Math.abs(sourceY - targetY) < 40;
  const offsetX = horizontal ? 0 : LABEL_LIFT_PX;
  const offsetY = horizontal ? -LABEL_LIFT_PX : 0;
  return (
    <>
      <BaseEdge id={id} path={edgePath} style={style} />
      {label === undefined || label === null ? null : (
        <EdgeLabelRenderer>
          <div
            className="nodrag nopan"
            style={{
              position: 'absolute',
              transform: `translate(-50%, -50%) translate(${labelX + offsetX + (reject ? 36 : 0)}px, ${labelY + offsetY}px)`,
              background: '#0b1322',
              border: `1px solid ${reject ? '#5b2a2a' : '#26324a'}`,
              color: reject ? '#f87171' : '#cbd6e6',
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
