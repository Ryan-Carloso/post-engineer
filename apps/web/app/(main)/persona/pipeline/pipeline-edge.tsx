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
  const [bezierPath, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  });
  const horizontal = Math.abs(targetX - sourceX) >= Math.abs(targetY - sourceY);
  const bow = reject && horizontal ? 46 : 0;
  const edgePath =
    bow === 0
      ? bezierPath
      : `M ${sourceX},${sourceY} C ${sourceX + (targetX - sourceX) * 0.35},${sourceY + bow} ${targetX - (targetX - sourceX) * 0.35},${targetY + bow} ${targetX},${targetY}`;
  const offsetX = horizontal ? 0 : LABEL_LIFT_PX;
  const offsetY = (horizontal ? -LABEL_LIFT_PX : 0) + (bow === 0 ? 0 : bow * 0.55);
  return (
    <>
      <BaseEdge id={id} path={edgePath} style={style} />
      {label === undefined || label === null ? null : (
        <EdgeLabelRenderer>
          <div
            className="nodrag nopan"
            style={{
              position: 'absolute',
              transform: `translate(-50%, -50%) translate(${labelX + offsetX + (reject ? (targetX - sourceX) * 0.16 : 0)}px, ${labelY + offsetY + (reject && horizontal ? bow * 0.3 : 0)}px)`,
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
