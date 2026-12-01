import type { ReactElement } from 'react';
import { MIN_COMPARED_VIDEOS } from '@/lib/experiments/prompt-comparison';

const DOT_PLOT_WIDTH = 280;
const DOT_PLOT_HEIGHT = 88;
const PAD_X = 14;
const PAD_Y = 12;

function dotPlotDomain(values: readonly number[]): { low: number; high: number } {
  const lowValue = Math.min(...values);
  const highValue = Math.max(...values);
  const pad = lowValue === highValue ? Math.max(Math.abs(lowValue) * 0.1, 1) : (highValue - lowValue) * 0.12;
  return { low: lowValue - pad, high: highValue + pad };
}

function dotPlotY(value: number, low: number, high: number): number {
  const span = high - low;
  const ratio = span === 0 ? 0.5 : (value - low) / span;
  return PAD_Y + (1 - ratio) * (DOT_PLOT_HEIGHT - PAD_Y * 2);
}

function dotPlotX(index: number): number {
  return DOT_PLOT_WIDTH / 2 + (((index * 17) % 7) - 3) * 4;
}

export function PromptViewsPlot({
  views,
  medianViews,
  baselineViews,
  label,
  medianLabel,
  baselineLabel,
}: {
  views: readonly number[];
  medianViews: number | null;
  baselineViews: number | null;
  label: string;
  medianLabel: string;
  baselineLabel: string;
}): ReactElement | null {
  if (views.length === 0) return null;
  const showMedian = views.length >= MIN_COMPARED_VIDEOS && medianViews !== null;
  const plotted = [...views];
  if (showMedian && medianViews !== null) plotted.push(medianViews);
  if (baselineViews !== null) plotted.push(baselineViews);
  const { low, high } = dotPlotDomain(plotted);
  const baselineY = baselineViews === null ? null : dotPlotY(baselineViews, low, high);
  const medianY = showMedian && medianViews !== null ? dotPlotY(medianViews, low, high) : null;
  return (
    <div className="flex flex-col gap-1">
      <svg
        role="img"
        aria-label={label}
        viewBox={`0 0 ${DOT_PLOT_WIDTH} ${DOT_PLOT_HEIGHT}`}
        className="h-22 w-full max-w-xs"
      >
        {baselineY !== null && (
          <line
            data-mark="baseline"
            x1={PAD_X}
            x2={DOT_PLOT_WIDTH - PAD_X}
            y1={baselineY}
            y2={baselineY}
            className="stroke-muted-text"
            strokeDasharray="4 3"
            strokeWidth="1"
          />
        )}
        {medianY !== null && (
          <line
            data-mark="median"
            x1={PAD_X}
            x2={DOT_PLOT_WIDTH - PAD_X}
            y1={medianY}
            y2={medianY}
            className="stroke-ink"
            strokeWidth="1.5"
          />
        )}
        {views.map((view, index) => (
          <circle
            key={`${index}-${view}`}
            data-views={view}
            cx={dotPlotX(index)}
            cy={dotPlotY(view, low, high)}
            r="3.5"
            className="fill-brand"
          />
        ))}
      </svg>
      {(medianY !== null || baselineY !== null) && (
        <p className="flex flex-wrap gap-3 text-[11px] text-muted-text">
          {medianY !== null && (
            <span className="inline-flex items-center gap-1">
              <span className="inline-block h-0.5 w-4 bg-ink" />
              {medianLabel}
            </span>
          )}
          {baselineY !== null && (
            <span className="inline-flex items-center gap-1">
              <span className="inline-block w-4 border-t border-dashed border-muted-text" />
              {baselineLabel}
            </span>
          )}
        </p>
      )}
    </div>
  );
}
