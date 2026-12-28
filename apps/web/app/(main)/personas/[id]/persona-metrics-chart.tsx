'use client';

import { CartesianGrid, Line, LineChart, XAxis, YAxis } from 'recharts';
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from '@/components/ui/chart';
import type { SocialProvider } from '@/lib/providers/registry';

export const PROVIDER_CHART_COLORS: Record<SocialProvider, string> = {
  youtube: '#ff0033',
  instagram: '#e1306c',
  bluesky: '#0285ff',
  linkedin: '#0a66c2',
  threads: '#6b7280',
  facebook: '#1877f2',
  pinterest: '#e60023',
  '3speak': '#ffa726',
  fanvue: '#8e24aa',
  telegram: '#229ed9',
  tumblr: '#36465d',
  ghost: '#738a94',
  wordpress: '#21759b',
  blogger: '#ff5722',
  mastodon: '#6364ff',
  devto: '#3b49df',
  hashnode: '#2962ff',
};

export const WHOP_CHART_COLOR = '#6741ff';

export interface PersonaChartSeries {
  key: string;
  label: string;
  color: string;
  values: Array<number | null>;
  total: number;
  hasData?: boolean;
  note?: string;
}

interface PersonaMetricsChartProps {
  days: string[];
  series: PersonaChartSeries[];
  dayLabel: (date: string) => string;
  formatNumber: (value: number) => string;
  noDayData: string;
}

export function PersonaMetricsChart({ days, series, dayLabel, formatNumber, noDayData }: PersonaMetricsChartProps): React.ReactElement {
  const config: ChartConfig = Object.fromEntries(
    series.map((entry) => [entry.key, { label: entry.label, color: entry.color }]),
  );
  const data = days.map((date, index) => {
    const row: Record<string, string | number | null> = { date };
    for (const entry of series) row[entry.key] = entry.values[index] ?? null;
    return row;
  });
  return (
    <div>
      <ChartContainer config={config} className="aspect-auto h-64 w-full" data-testid="persona-metrics-chart">
        <LineChart data={data} margin={{ left: 0, right: 12, top: 8, bottom: 4 }}>
          <CartesianGrid vertical={false} />
          <XAxis
            dataKey="date"
            tickFormatter={(value: string) => dayLabel(value)}
            tickLine={false}
            axisLine={false}
            minTickGap={24}
          />
          <YAxis width={44} tickLine={false} axisLine={false} allowDecimals={false} />
          <ChartTooltip filterNull={false} content={<ChartTooltipContent emptyValueLabel={noDayData} labelFormatter={(value) => dayLabel(String(value))} />} />
          {series.filter((entry) => entry.hasData !== false).map((entry) => (
            <Line
              key={entry.key}
              dataKey={entry.key}
              type="monotone"
              stroke={entry.color}
              strokeWidth={2}
              dot={false}
            />
          ))}
        </LineChart>
      </ChartContainer>
      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5" data-testid="persona-metrics-legend">
        {series.map((entry) => (
          <li key={entry.key} className="flex items-center gap-1.5 text-sm text-muted-text">
            <span aria-hidden className="size-2.5 rounded-full" style={{ backgroundColor: entry.color }} />
            <span>{entry.label}</span>
            {entry.hasData === false ? null : (
              <span className="font-semibold text-ink tabular-nums">{formatNumber(entry.total)}</span>
            )}
            {entry.note ? <span>{entry.note}</span> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
