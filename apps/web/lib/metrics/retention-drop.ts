import type { RetentionDrop } from '@/lib/contracts/metrics';
import {
  RETENTION_DROP_MIN_FRACTION,
  RETENTION_ENDING_START_RATIO,
  RETENTION_OPENING_END_RATIO,
  type RetentionDropPhase,
} from '@/lib/contracts/retention-drop';

interface CurvePoint {
  ratio: number;
  audienceWatchRatio: number;
}

const ISO_DURATION = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseIsoDurationSeconds(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const match = ISO_DURATION.exec(value);
  if (match === null) return null;
  const [, days, hours, minutes, seconds] = match;
  const hasTimePart = hours !== undefined || minutes !== undefined || seconds !== undefined;
  if (value.includes('T') && !hasTimePart) return null;
  const total =
    Number(days ?? 0) * 86_400 + Number(hours ?? 0) * 3_600 + Number(minutes ?? 0) * 60 + Number(seconds ?? 0);
  return Number.isSafeInteger(total) && total > 0 ? total : null;
}

export function videoDurationSeconds(videoInfo: unknown): number | null {
  if (!isRecord(videoInfo)) return null;
  const contentDetails = videoInfo.contentDetails;
  if (!isRecord(contentDetails)) return null;
  return parseIsoDurationSeconds(contentDetails.duration);
}

function phaseAt(ratio: number): RetentionDropPhase {
  if (ratio < RETENTION_OPENING_END_RATIO) return 'opening';
  if (ratio >= RETENTION_ENDING_START_RATIO) return 'ending';
  return 'middle';
}

export function findRetentionDrop(points: readonly CurvePoint[], durationSeconds: number | null): RetentionDrop | null {
  const curve = points
    .filter((point) => Number.isFinite(point.ratio) && Number.isFinite(point.audienceWatchRatio))
    .sort((a, b) => a.ratio - b.ratio);
  if (curve.length < 2) return null;
  const startingAudience = curve[0].audienceWatchRatio;
  if (startingAudience <= 0) return null;
  let steepest: { from: CurvePoint; to: CurvePoint; fraction: number } | null = null;
  for (let index = 1; index < curve.length; index += 1) {
    const from = curve[index - 1];
    const to = curve[index];
    const fraction = (from.audienceWatchRatio - to.audienceWatchRatio) / startingAudience;
    if (steepest === null || fraction > steepest.fraction) steepest = { from, to, fraction };
  }
  if (steepest === null || steepest.fraction < RETENTION_DROP_MIN_FRACTION) return null;
  const atRatio = steepest.from.ratio;
  return {
    atRatio,
    atSeconds: durationSeconds === null ? null : Math.round(atRatio * durationSeconds),
    fromWatch: steepest.from.audienceWatchRatio,
    toWatch: steepest.to.audienceWatchRatio,
    phase: phaseAt(atRatio),
  };
}
