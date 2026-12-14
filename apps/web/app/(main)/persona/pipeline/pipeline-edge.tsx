'use client';

import type { CSSProperties } from 'react';
import { BaseEdge, EdgeLabelRenderer, getBezierPath, type EdgeProps } from '@xyflow/react';

const LABEL_LIFT_PX = 14;

function buildEdgePath(bezierPath: string, sourceX: number, sourceY: number, targetX: number, targetY: number, bow: number): string {
  if (bow === 0) return bezierPath;
  const span = targetX - sourceX;
  return `M ${sourceX},${sourceY} C ${sourceX + span * 0.35},${sourceY + bow} ${targetX - span * 0.35},${targetY + bow} ${targetX},${targetY}`;
}

function labelOffset(reject: boolean, horizontal: boolean, bow: number, sourceX: number, targetX: number): { x: number; y: number } {
  const liftX = horizontal ? 0 : LABEL_LIFT_PX;
  const liftY = horizontal ? -LABEL_LIFT_PX : 0;
  const bowLift = bow === 0 ? 0 : bow * 0.55;
  const bowExtra = reject && horizontal ? bow * 0.3 : 0;
  const rejectX = reject ? (targetX - sourceX) * 0.16 : 0;
  return { x: liftX + rejectX, y: liftY + bowLift + bowExtra };
}

function labelStyle(reject: boolean, selected: boolean | undefined): CSSProperties {
  return {
    position: 'absolute',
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
  const edgePath = buildEdgePath(bezierPath, sourceX, sourceY, targetX, targetY, bow);
  const offset = labelOffset(reject, horizontal, bow, sourceX, targetX);
  return (
    <>
      <BaseEdge id={id} path={edgePath} style={style} />
      {label === undefined || label === null ? null : (
        <EdgeLabelRenderer>
          <div
            className="nodrag nopan"
            style={{
              ...labelStyle(reject, selected),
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
