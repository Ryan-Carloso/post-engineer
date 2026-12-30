'use client';

import { Fragment } from 'react';
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from 'recharts';
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from '@/components/ui/chart';
import { useI18n } from '@/lib/i18n/provider';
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
  siteUrl?: string;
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

interface NoteGroup {
  note: string | undefined;
  entries: PersonaChartSeries[];
}

function NetworkName({ entry }: { entry: PersonaChartSeries }): React.ReactElement {
  if (entry.siteUrl === undefined) return <>{entry.label}</>;
  return (
    <a href={entry.siteUrl} target="_blank" rel="noopener noreferrer" className="text-ink underline underline-offset-2">
      {entry.label}
    </a>
  );
}

function groupByNote(series: readonly PersonaChartSeries[]): NoteGroup[] {
  const groups: NoteGroup[] = [];
  for (const entry of series) {
    const group = groups.find((candidate) => candidate.note === entry.note);
    if (group === undefined) groups.push({ note: entry.note, entries: [entry] });
    else group.entries.push(entry);
  }
  return groups;
}

export function PersonaMetricsChart({ days, series, dayLabel, formatNumber }: PersonaMetricsChartProps): React.ReactElement {
  const { t } = useI18n();
  const config: ChartConfig = Object.fromEntries(
    series.map((entry) => [entry.key, { label: entry.label, color: entry.color }]),
  );
  const data = days.map((date, index) => {
    const row: Record<string, string | number | null> = { date };
    for (const entry of series) row[entry.key] = entry.values[index] ?? null;
    return row;
  });
  const measured = series.filter((entry) => entry.hasData !== false).sort((a, b) => b.total - a.total);
  const active = measured.some((entry) => entry.total > 0) ? measured.filter((entry) => entry.total > 0) : measured;
  const quiet = measured.filter((entry) => !active.includes(entry));
  const waiting = groupByNote(series.filter((entry) => entry.hasData === false));
  const hiddenCount = quiet.length + series.length - measured.length;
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
          <ChartTooltip filterNull={false} content={<ChartTooltipContent emptyValueLabel={t('personaKit.noDayData')} labelFormatter={(value) => dayLabel(String(value))} />} />
          {active.map((entry) => (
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
      <div data-testid="persona-metrics-legend" className="mt-4 space-y-3">
        {active.length === 0 ? null : (
          <ul className="flex flex-wrap gap-x-6 gap-y-2">
            {active.map((entry) => (
              <li key={entry.key} className="flex items-center gap-2 text-sm">
                <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: entry.color }} />
                <span className="text-muted-text">{entry.label}</span>
                <span className="font-semibold text-ink tabular-nums">{formatNumber(entry.total)}</span>
                {entry.note ? <span className="text-xs text-muted-text">{entry.note}</span> : null}
              </li>
            ))}
          </ul>
        )}
        {hiddenCount === 0 ? null : (
          <details open={active.length === 0} className="text-xs leading-5 text-muted-text">
            <summary className="cursor-pointer hover:text-ink">{t('personaKit.otherNetworks', { count: hiddenCount })}</summary>
            {quiet.length === 0 ? null : (
              <p className="mt-2">{quiet.map((entry) => `${entry.label} ${formatNumber(entry.total)}`).join(', ')}</p>
            )}
            {waiting.map(({ note, entries }) => (
              <p key={entries.map((entry) => entry.key).join()} className="mt-1">
                {entries.map((entry, index) => (
                  <Fragment key={entry.key}>
                    {index === 0 ? null : ', '}
                    <NetworkName entry={entry} />
                  </Fragment>
                ))}{' '}
                {note}
              </p>
            ))}
          </details>
        )}
      </div>
    </div>
  );
}
