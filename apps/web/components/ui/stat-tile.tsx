import { Card } from './card';
import { RollingNumber } from '@/components/motion/rolling-number';
import { cn } from '@/lib/utils';

const SPARKLINE_WIDTH = 100;
const SPARKLINE_HEIGHT = 32;
const SPARKLINE_PAD = 2;

function formatCoord(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

function sparklinePaths(values: readonly number[]): { line: string; area: string } {
  const min = Math.min(...values);
  const max = Math.max(...values);
  const last = values.length - 1;
  const coords = values.map((value, index) => {
    const x = last === 0 ? SPARKLINE_WIDTH / 2 : (index / last) * SPARKLINE_WIDTH;
    const y = min === max
      ? SPARKLINE_HEIGHT / 2
      : SPARKLINE_PAD + (1 - (value - min) / (max - min)) * (SPARKLINE_HEIGHT - SPARKLINE_PAD * 2);
    return { x, y };
  });
  const line = coords
    .map((point, index) => `${index === 0 ? 'M' : 'L'}${formatCoord(point.x)} ${formatCoord(point.y)}`)
    .join('');
  const first = coords[0] ?? { x: 0, y: SPARKLINE_HEIGHT / 2 };
  const end = coords[last] ?? first;
  const area = `M${formatCoord(first.x)} ${formatCoord(SPARKLINE_HEIGHT)}`
    + coords.map((point) => `L${formatCoord(point.x)} ${formatCoord(point.y)}`).join('')
    + `L${formatCoord(end.x)} ${formatCoord(SPARKLINE_HEIGHT)}Z`;
  return { line, area };
}

export function StatTile({
  label,
  value,
  amount = null,
  hint,
  series,
}: {
  label: string;
  value: string;
  amount?: number | null;
  hint?: string;
  series?: readonly number[];
}): React.ReactElement {
  const sparkline = series !== undefined && series.length >= 3 ? sparklinePaths(series) : null;
  return (
    <Card padding="sm">
      <p className="text-xs font-semibold text-muted-text">{label}</p>
      <p className="mt-1 truncate text-2xl font-bold tracking-tight text-ink"><RollingNumber value={value} amount={amount} /></p>
      {sparkline !== null && (
        <svg
          aria-hidden="true"
          viewBox={`0 0 ${SPARKLINE_WIDTH} ${SPARKLINE_HEIGHT}`}
          preserveAspectRatio="none"
          className="mt-2 h-8 w-full"
        >
          <path d={sparkline.area} fill="var(--chart-1)" fillOpacity={0.18} />
          <path
            d={sparkline.line}
            fill="none"
            stroke="var(--chart-1)"
            strokeWidth={1.5}
            strokeLinejoin="round"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
      )}
      {hint !== undefined && <p className={cn('text-xs text-muted-text tabular-nums', sparkline !== null && 'mt-1')}>{hint}</p>}
    </Card>
  );
}
