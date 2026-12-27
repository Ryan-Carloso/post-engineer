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
}

function isIsolated(values: PersonaChartSeries['values'], index: number): boolean {
  return (values[index] ?? null) !== null && (values[index - 1] ?? null) === null && (values[index + 1] ?? null) === null;
}

function IsolatedDot({ values, color, cx, cy, index }: {
  values: PersonaChartSeries['values'];
  color: string;
  cx?: number;
  cy?: number;
  index?: number;
}): React.ReactElement | null {
  if (index === undefined || !isIsolated(values, index)) return null;
  return <circle cx={cx} cy={cy} r={3} fill={color} />;
}

function groupByNote(series: readonly PersonaChartSeries[]): Array<{ note: string | undefined; labels: string[] }> {
  const groups: Array<{ note: string | undefined; labels: string[] }> = [];
  for (const entry of series) {
    const group = groups.find((candidate) => candidate.note === entry.note);
    if (group === undefined) groups.push({ note: entry.note, labels: [entry.label] });
    else group.labels.push(entry.label);
  }
  return groups;
}

export function PersonaMetricsChart({ days, series, dayLabel, formatNumber }: PersonaMetricsChartProps): React.ReactElement {
  const config: ChartConfig = Object.fromEntries(
    series.map((entry) => [entry.key, { label: entry.label, color: entry.color }]),
  );
  const data = days.map((date, index) => {
    const row: Record<string, string | number | null> = { date };
    for (const entry of series) row[entry.key] = entry.values[index] ?? null;
    return row;
  });
  const measured = series.filter((entry) => entry.hasData !== false).sort((a, b) => b.total - a.total);
  const waiting = groupByNote(series.filter((entry) => entry.hasData === false));
  return (
    <div>
      <ChartContainer config={config} className="aspect-auto h-60 w-full" data-testid="persona-metrics-chart">
        <LineChart data={data} margin={{ left: 0, right: 16, top: 8, bottom: 4 }}>
          <CartesianGrid vertical={false} />
          <XAxis
            dataKey="date"
            tickFormatter={(value: string) => dayLabel(value)}
            tickLine={false}
            axisLine={false}
            minTickGap={24}
          />
          <YAxis width={36} tickLine={false} axisLine={false} allowDecimals={false} />
          <ChartTooltip content={<ChartTooltipContent labelFormatter={(value) => dayLabel(String(value))} />} />
          {series.map((entry) => (
            <Line
              key={entry.key}
              dataKey={entry.key}
              type="linear"
              stroke={entry.color}
              strokeWidth={2}
              isAnimationActive={false}
              dot={<IsolatedDot values={entry.values} color={entry.color} />}
            />
          ))}
        </LineChart>
      </ChartContainer>
      <div data-testid="persona-metrics-legend">
        {measured.length === 0 ? null : (
          <ul className="mt-4 grid gap-x-8 border-t border-line pt-3 sm:grid-cols-2">
            {measured.map((entry) => (
              <li key={entry.key} className="flex min-h-8 items-center gap-2 text-sm">
                <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: entry.color }} />
                <span className="shrink-0 text-ink">{entry.label}</span>
                {entry.note ? <span className="min-w-0 truncate text-xs text-muted-text">{entry.note}</span> : null}
                <span className="ml-auto font-semibold text-ink tabular-nums">{formatNumber(entry.total)}</span>
              </li>
            ))}
          </ul>
        )}
        {waiting.map(({ note, labels }) => (
          <p key={labels.join()} className="mt-3 text-xs leading-5 text-muted-text">
            {labels.join(', ')} {note}
          </p>
        ))}
      </div>
    </div>
  );
}
