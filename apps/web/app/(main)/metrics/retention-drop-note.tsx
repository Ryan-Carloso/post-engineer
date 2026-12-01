'use client';

import type { RetentionDrop } from '@/lib/contracts/metrics';
import type { RetentionDropPhase } from '@/lib/contracts/retention-drop';
import type { TranslationKey } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/provider';

const PHASE_KEYS: Record<RetentionDropPhase, TranslationKey> = {
  opening: 'metrics.curveDropPhaseOpening',
  middle: 'metrics.curveDropPhaseMiddle',
  ending: 'metrics.curveDropPhaseEnding',
};

const toPercent = (value: number): number => Math.round(value * 1000) / 10;

export function videoClock(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export function RetentionDropNote({ drop }: { drop: RetentionDrop | null }): React.ReactElement {
  const { t } = useI18n();
  if (drop === null) {
    return <p className="mt-2 text-xs text-muted-text">{t('metrics.curveNoDrop')}</p>;
  }
  const time = drop.atSeconds === null
    ? t('metrics.curveAxis', { percent: toPercent(drop.atRatio) })
    : videoClock(drop.atSeconds);
  return (
    <p
      data-testid="retention-drop-note"
      className="mt-2 rounded-lg border border-warning/30 bg-warning-soft/70 px-3 py-2 text-xs font-medium text-warning"
    >
      {t('metrics.curveDropAt', {
        time,
        phase: t(PHASE_KEYS[drop.phase]),
        from: toPercent(drop.fromWatch),
        to: toPercent(drop.toWatch),
      })}
    </p>
  );
}
