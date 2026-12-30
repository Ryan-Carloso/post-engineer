import '@testing-library/jest-dom/vitest';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import * as React from 'react';
import type { ReactNode } from 'react';

vi.mock('recharts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('recharts')>();
  function ResponsiveContainerStub({ children }: { children: ReactNode }): React.ReactElement {
    return (
      <div>
        {React.Children.map(children, (child) =>
          React.isValidElement(child)
            ? React.cloneElement(child as React.ReactElement<Record<string, unknown>>, { width: 600, height: 300 })
            : child,
        )}
      </div>
    );
  }
  return { ...actual, ResponsiveContainer: ResponsiveContainerStub };
});

import { I18nProvider } from '@/lib/i18n/provider';
import { PersonaMetricsChart, type PersonaChartSeries } from '../persona-metrics-chart';

const SERIES: PersonaChartSeries[] = [
  { key: 'youtube', label: 'YouTube', color: '#ff0033', values: [10, null, 30], total: 40 },
  { key: 'whop', label: 'Whop', color: '#6741ff', values: [1, 2, 3], total: 6 },
];

function show(series: PersonaChartSeries[] = SERIES): void {
  render(
    <I18nProvider><PersonaMetricsChart
      days={['2026-12-24', '2026-12-25', '2026-12-26']}
      series={series}
      dayLabel={(date) => `day ${date}`}
      formatNumber={(value) => `#${value}`}
    /></I18nProvider>,
  );
}

describe('PersonaMetricsChart', () => {
  it('renders the chart with one coloured series per entry', () => {
    show();
    expect(screen.getByTestId('persona-metrics-chart')).toBeInTheDocument();
    const styles = [...document.querySelectorAll('style')].map((el) => el.textContent ?? '');
    expect(styles.some((css) => css.includes('--color-youtube: #ff0033;'))).toBe(true);
    expect(styles.some((css) => css.includes('--color-whop: #6741ff;'))).toBe(true);
  });

  it('shows a legend under the chart with the colour dot, the name and the period total per series', () => {
    show();
    const legend = screen.getByTestId('persona-metrics-legend');
    expect(legend).toHaveTextContent('YouTube');
    expect(legend).toHaveTextContent('#40');
    expect(legend).toHaveTextContent('Whop');
    expect(legend).toHaveTextContent('#6');
    const dots = legend.querySelectorAll('span[aria-hidden="true"]');
    expect(dots).toHaveLength(2);
    expect((dots[0] as HTMLElement).style.backgroundColor).toBe('rgb(255, 0, 51)');
    expect((dots[1] as HTMLElement).style.backgroundColor).toBe('rgb(103, 65, 255)');
  });

  it('says a day has no data instead of showing nothing for it', () => {
    show([SERIES[0]]);
    const chart = screen.getByTestId('persona-metrics-chart').querySelector('.recharts-wrapper');
    if (chart === null) throw new Error('chart not rendered');
    fireEvent.mouseMove(chart, { clientX: 316, clientY: 100 });
    expect(screen.getAllByText('day 2026-12-25').length).toBeGreaterThan(0);
    expect(screen.getByText('ainda sem dados deste dia')).toBeInTheDocument();
  });

  it('renders an empty legend when there are no series', () => {
    show([]);
    expect(screen.getByTestId('persona-metrics-legend')).toBeEmptyDOMElement();
  });

  it('groups networks that share a note into one line instead of repeating it', () => {
    show([
      ...SERIES,
      { key: 'tumblr', label: 'Tumblr', color: '#36465d', values: [null, null, null], total: 0, hasData: false, note: 'no data yet' },
      { key: 'blogger', label: 'Blogger', color: '#ff5722', values: [null, null, null], total: 0, hasData: false, note: 'no data yet' },
    ]);
    expect(screen.getByText('Tumblr, Blogger no data yet')).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
  });

  it('links a network without data to its site', () => {
    show([
      ...SERIES,
      { key: 'tumblr', label: 'Tumblr', color: '#36465d', values: [null, null, null], total: 0, hasData: false, note: 'no views', siteUrl: 'https://a.tumblr.com/post/1' },
    ]);
    const link = screen.getByRole('link', { name: 'Tumblr', hidden: true });
    expect(link).toHaveAttribute('href', 'https://a.tumblr.com/post/1');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('draws and lists only networks with a total, and folds the rest', () => {
    show([...SERIES, { key: 'bluesky', label: 'Bluesky', color: '#0285ff', values: [0, 0, 0], total: 0 }]);
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(document.querySelectorAll('.recharts-line')).toHaveLength(2);
    const others = screen.getByText('Outras redes (1)').closest('details');
    expect(others).not.toHaveAttribute('open');
    expect(others).toHaveTextContent('Bluesky #0');
  });

  it('keeps every measured network when none has a total yet', () => {
    show([{ key: 'bluesky', label: 'Bluesky', color: '#0285ff', values: [0, 0, 0], total: 0 }]);
    expect(screen.getByRole('listitem')).toHaveTextContent('Bluesky#0');
    expect(screen.queryByText(/Outras redes/)).toBeNull();
  });

  it('marks a day with no neighbours, which a line alone cannot draw', () => {
    show([{ key: 'youtube', label: 'YouTube', color: '#ff0033', values: [null, 12, null], total: 12 }]);
    expect(screen.getByTestId('persona-metrics-chart').querySelectorAll('circle')).toHaveLength(1);
  });
});
