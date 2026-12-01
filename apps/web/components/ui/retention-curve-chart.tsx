'use client';

import { CartesianGrid, Line, LineChart, ReferenceLine, XAxis, YAxis } from 'recharts';
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from '@/components/ui/chart';

export interface RetentionCurveDatum {
  ratio: number;
  audienceWatchRatio: number;
  relativeRetentionPerformance: number | null;
}

interface RetentionCurveChartProps {
  points: RetentionCurveDatum[];
  watchingLabel: string;
  relativeLabel: string;
  axisLabel: (percent: number) => string;
  dropMarker?: { atRatio: number; label: string } | null;
}

const toPercent = (value: number): number => Math.round(value * 1000) / 10;

export function RetentionCurveChart({ points, watchingLabel, relativeLabel, axisLabel, dropMarker = null }: RetentionCurveChartProps): React.ReactElement {
  const config: ChartConfig = {
    watching: { label: watchingLabel, color: '#ff544c' },
    relative: { label: relativeLabel, theme: { light: '#94a3b8', dark: '#7f8da3' } },
  };
  const data = points.map((point) => ({
    elapsed: toPercent(point.ratio),
    watching: toPercent(point.audienceWatchRatio),
    relative: point.relativeRetentionPerformance === null ? null : toPercent(point.relativeRetentionPerformance),
  }));
  const hasRelative = data.some((datum) => datum.relative !== null);
  return (
    <ChartContainer config={config} className="aspect-auto h-56 w-full">
      <LineChart data={data} margin={{ left: 0, right: 12, top: 8, bottom: 4 }}>
        <CartesianGrid vertical={false} />
        <XAxis
          dataKey="elapsed"
          type="number"
          domain={[0, 100]}
          ticks={[0, 25, 50, 75, 100]}
          tickFormatter={(value: number) => `${value}%`}
          tickLine={false}
          axisLine={false}
        />
        <YAxis width={44} tickFormatter={(value: number) => `${value}%`} tickLine={false} axisLine={false} />
        <ChartTooltip
          content={<ChartTooltipContent
            labelFormatter={(_label, payload) => {
              const elapsed: unknown = payload?.[0]?.payload?.elapsed;
              return typeof elapsed === 'number' ? axisLabel(elapsed) : '';
            }}
            formatter={(value, name) => `${String(config[String(name)]?.label ?? name)}: ${String(value)}%`}
          />}
        />
        {dropMarker !== null && (
          <ReferenceLine
            x={toPercent(dropMarker.atRatio)}
            stroke="var(--color-warning)"
            strokeDasharray="3 3"
            label={{ value: dropMarker.label, position: 'insideTopRight', fill: 'var(--color-warning)', fontSize: 11 }}
          />
        )}
        <Line dataKey="watching" type="monotone" stroke="var(--color-watching)" strokeWidth={2} dot={false} />
        {hasRelative && (
          <Line dataKey="relative" type="monotone" stroke="var(--color-relative)" strokeWidth={1.5} strokeDasharray="4 4" dot={false} />
        )}
      </LineChart>
    </ChartContainer>
  );
}
