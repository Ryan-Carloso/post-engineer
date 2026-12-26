import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { disableMotion, enableMotion } from '@/test/enable-motion';
import { rubberBand, useRubberBand } from '../use-rubber-band';

function Scroller(): React.ReactElement {
  const ref = useRubberBand();
  return <div ref={ref} data-testid="scroller"><div data-testid="content">rows</div></div>;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  disableMotion();
});

describe('rubberBand', () => {
  it('resists more the further it is pulled and never passes the limit', () => {
    expect(rubberBand(0)).toBe(0);
    expect(rubberBand(50)).toBeGreaterThan(0);
    expect(rubberBand(200)).toBeLessThan(200);
    expect(rubberBand(1e6)).toBeLessThan(72);
    expect(rubberBand(-50)).toBe(-rubberBand(50));
  });
});

describe('useRubberBand', () => {
  it('stretches past the edge and snaps back when the wheel stops', () => {
    enableMotion();
    render(<Scroller />);
    fireEvent.wheel(screen.getByTestId('scroller'), { deltaY: -40 });
    expect(screen.getByTestId('content').style.transform).toMatch(/^translateY\(\d/);
    vi.advanceTimersByTime(200);
    expect(screen.getByTestId('content').style.transform).toBe('');
  });

  it('leaves the scroll alone in the middle of the list', () => {
    enableMotion();
    render(<Scroller />);
    const scroller = screen.getByTestId('scroller');
    Object.defineProperties(scroller, { scrollTop: { value: 50 }, clientHeight: { value: 100 }, scrollHeight: { value: 400 } });
    fireEvent.wheel(scroller, { deltaY: 40 });
    expect(screen.getByTestId('content').style.transform).toBe('');
  });

  it('follows the finger and lets go on touch end', () => {
    enableMotion();
    render(<Scroller />);
    const scroller = screen.getByTestId('scroller');
    fireEvent.touchStart(scroller, { touches: [{ clientY: 100 }] });
    fireEvent.touchMove(scroller, { touches: [{ clientY: 160 }] });
    expect(screen.getByTestId('content').style.transform).not.toBe('');
    fireEvent.touchEnd(scroller);
    expect(screen.getByTestId('content').style.transform).toBe('');
  });

  it('does nothing for people who asked for less motion', () => {
    enableMotion(true);
    render(<Scroller />);
    fireEvent.wheel(screen.getByTestId('scroller'), { deltaY: -40 });
    expect(screen.getByTestId('content').style.transform).toBe('');
  });
});
