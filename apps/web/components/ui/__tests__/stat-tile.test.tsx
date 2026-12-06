import '@testing-library/jest-dom/vitest';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { StatTile } from '../stat-tile';

function paths(container: HTMLElement): SVGPathElement[] {
  return [...container.querySelectorAll('path')];
}

describe('StatTile', () => {
  it('keeps the number as the accessible value when there is no series', () => {
    const { container } = render(<StatTile label="Views" value="70" />);
    expect(screen.getByText('Views')).toBeInTheDocument();
    expect(screen.getByText('70')).toBeInTheDocument();
    expect(screen.getByText('70').closest('svg')).toBeNull();
    expect(container.querySelector('svg')).toBeNull();
    expect(container.querySelectorAll('p')).toHaveLength(2);
  });

  it('hides the sparkline when the series has fewer than three points', () => {
    for (const series of [[], [4], [1, 100]] as const) {
      const { container, unmount } = render(<StatTile label="Views" value="4" series={series} hint="One per video per network" />);
      expect(container.querySelector('svg')).toBeNull();
      expect(screen.getByText('4').closest('svg')).toBeNull();
      expect(screen.getByText('One per video per network')).toBeInTheDocument();
      expect(screen.getByText('One per video per network')).not.toHaveClass('mt-1');
      unmount();
    }
  });

  it('draws a decorative area sparkline once three points exist', () => {
    const { container } = render(
      <StatTile label="Views" value="30" series={[0, 10, 20]} hint="Rising across publish days" />,
    );
    const svg = container.querySelector('svg');
    expect(svg).not.toBeNull();
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    expect(svg).toHaveAttribute('viewBox', '0 0 100 32');
    expect(svg).toHaveAttribute('preserveAspectRatio', 'none');
    expect(svg?.querySelector('title')).toBeNull();
    expect(svg?.textContent).toBe('');
    expect(screen.getByText('Views').closest('svg')).toBeNull();
    expect(screen.getByText('30').closest('svg')).toBeNull();
    expect(screen.getByText('Rising across publish days').closest('svg')).toBeNull();
    const [area, line] = paths(container);
    expect(area).toHaveAttribute('d', 'M0 32L0 30L50 16L100 2L100 32Z');
    expect(area).toHaveAttribute('fill', 'var(--chart-1)');
    expect(area).toHaveAttribute('fill-opacity', '0.18');
    expect(line).toHaveAttribute('d', 'M0 30L50 16L100 2');
    expect(line).toHaveAttribute('stroke', 'var(--chart-1)');
    expect(line).toHaveAttribute('fill', 'none');
    expect(line).toHaveAttribute('stroke-width', '1.5');
    expect(line).toHaveAttribute('stroke-linejoin', 'round');
    expect(line).toHaveAttribute('stroke-linecap', 'round');
    expect(line).toHaveAttribute('vector-effect', 'non-scaling-stroke');
    expect(screen.getByText('Rising across publish days')).toHaveClass('mt-1');
  });

  it('draws a flat line through the middle when every point is equal', () => {
    const { container } = render(<StatTile label="Engagement" value="12" series={[4, 4, 4]} />);
    const [area, line] = paths(container);
    expect(line).toHaveAttribute('d', 'M0 16L50 16L100 16');
    expect(area).toHaveAttribute('d', 'M0 32L0 16L50 16L100 16L100 32Z');
  });

  it('rounds sparkline coordinates to one decimal', () => {
    const { container } = render(<StatTile label="Views" value="4" series={[0, 1, 3]} />);
    const [, line] = paths(container);
    expect(line).toHaveAttribute('d', 'M0 30L50 20.7L100 2');
  });
});
