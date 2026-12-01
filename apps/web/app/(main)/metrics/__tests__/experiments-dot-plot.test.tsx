import '@testing-library/jest-dom/vitest';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { PromptViewsPlot } from '../experiments-dot-plot';

function plot(overrides: Partial<Parameters<typeof PromptViewsPlot>[0]> = {}) {
  return render(
    <PromptViewsPlot
      views={[1, 2, 3, 4, 5]}
      medianViews={100}
      baselineViews={null}
      label="Views for Calm hook"
      medianLabel="Median"
      baselineLabel="Account"
      {...overrides}
    />,
  );
}

function axis(element: Element, name: string): number {
  return Number(element.getAttribute(name));
}

describe('PromptViewsPlot', () => {
  it('returns nothing when the prompt has no videos', () => {
    const { container } = plot({ views: [], medianViews: null });
    expect(container).toBeEmptyDOMElement();
  });

  it('places every video, the median, and the baseline on the padded scale', () => {
    plot();
    const chart = screen.getByRole('img', { name: 'Views for Calm hook' });
    expect(chart).toHaveAttribute('viewBox', '0 0 280 88');
    expect(chart).toHaveClass('h-22', 'w-full', 'max-w-xs');
    const circles = [...chart.querySelectorAll('circle')];
    expect(circles).toHaveLength(5);
    expect(circles.map((circle) => axis(circle, 'cx'))).toEqual([128, 140, 152, 136, 148]);
    expect(circles.map((circle) => axis(circle, 'cy'))).toEqual([
      expect.closeTo(69.80645161290323, 6),
      expect.closeTo(69.2851091560769, 6),
      expect.closeTo(68.76376669925057, 6),
      expect.closeTo(68.24242424242425, 6),
      expect.closeTo(67.72108178559792, 6),
    ]);
    for (const circle of circles) {
      expect(circle).toHaveAttribute('r', '3.5');
      expect(circle).toHaveClass('fill-brand');
    }
    const median = chart.querySelector('[data-mark="median"]');
    expect(median).not.toBeNull();
    expect(axis(median as Element, 'x1')).toBe(14);
    expect(axis(median as Element, 'x2')).toBe(266);
    expect(axis(median as Element, 'y1')).toBeCloseTo(18.193548387096776, 6);
    expect(median).toHaveAttribute('y2', median?.getAttribute('y1'));
    expect(median).toHaveAttribute('stroke-width', '1.5');
    expect(median).toHaveClass('stroke-ink');
    expect(median).not.toHaveAttribute('stroke-dasharray');
    expect(chart.querySelector('[data-mark="baseline"]')).toBeNull();
    expect(screen.getByText('Median')).toBeInTheDocument();
    expect(screen.queryByText('Account')).not.toBeInTheDocument();
  });

  it('draws only the dashed baseline when the sample is too small for a median', () => {
    plot({ views: [10, 20, 30], medianViews: 20, baselineViews: 15 });
    const chart = screen.getByRole('img', { name: 'Views for Calm hook' });
    expect(chart.querySelector('[data-mark="median"]')).toBeNull();
    const baseline = chart.querySelector('[data-mark="baseline"]');
    expect(baseline).not.toBeNull();
    expect(axis(baseline as Element, 'x1')).toBe(14);
    expect(axis(baseline as Element, 'x2')).toBe(266);
    expect(axis(baseline as Element, 'y1')).toBeCloseTo(56.90322580645161, 6);
    expect(baseline).toHaveAttribute('stroke-dasharray', '4 3');
    expect(baseline).toHaveAttribute('stroke-width', '1');
    expect(baseline).toHaveClass('stroke-muted-text');
    const circles = [...chart.querySelectorAll('circle')];
    expect(circles.map((circle) => axis(circle, 'cx'))).toEqual([128, 140, 152]);
    expect(axis(circles[0] as Element, 'cy')).toBeCloseTo(69.80645161290323, 6);
    expect(axis(circles[1] as Element, 'cy')).toBeCloseTo(44, 6);
    expect(axis(circles[2] as Element, 'cy')).toBeCloseTo(18.19354838709677, 6);
    expect(screen.getByText('Account')).toBeInTheDocument();
    expect(screen.queryByText('Median')).not.toBeInTheDocument();
  });

  it('keeps two videos with the same view count and skips a missing median', () => {
    plot({ views: [4, 4, 4, 4, 4], medianViews: null, baselineViews: 4 });
    const chart = screen.getByRole('img', { name: 'Views for Calm hook' });
    expect(chart.querySelectorAll('circle')).toHaveLength(5);
    expect(chart.querySelector('[data-mark="median"]')).toBeNull();
    expect(chart.querySelector('[data-mark="baseline"]')).not.toBeNull();
    for (const circle of chart.querySelectorAll('circle')) {
      expect(axis(circle, 'cy')).toBeCloseTo(44, 6);
    }
  });
});
