import '@testing-library/jest-dom/vitest';
import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { disableMotion, enableMotion } from '@/test/enable-motion';
import { CopyIcon } from '../copy-icon';
import { DecodeText, scrambleText } from '../decode-text';
import { ProgressCheck } from '../progress-check';
import { RollingNumber } from '../rolling-number';
import { SlidingHighlight } from '../sliding-highlight';

afterEach(() => {
  vi.useRealTimers();
  disableMotion();
});

describe('RollingNumber', () => {
  it('rolls only the digits that changed, in the direction of the change', () => {
    enableMotion();
    const { container, rerender } = render(<RollingNumber value="129" amount={129} />);
    expect(container.querySelector('.motion-digit')).toBeNull();
    rerender(<RollingNumber value="131" amount={131} />);
    expect(Array.from(container.querySelectorAll('.motion-digit'), (digit) => digit.textContent)).toEqual(['3', '1']);
    expect(container.querySelector('.motion-digit')).toHaveAttribute('data-direction', 'up');
    rerender(<RollingNumber value="130" amount={130} />);
    expect(container.querySelector('.motion-digit')).toHaveAttribute('data-direction', 'down');
    expect(screen.getByText('130')).toHaveClass('sr-only');
  });

  it('pulses only when asked', () => {
    enableMotion();
    const { container, rerender } = render(<RollingNumber value="1" amount={1} pulse />);
    rerender(<RollingNumber value="2" amount={2} pulse />);
    expect(container.querySelector('.motion-pop')).not.toBeNull();
  });

  it('swaps plain text without motion or without a number to compare', () => {
    const { container, rerender } = render(<RollingNumber value="1" amount={1} />);
    rerender(<RollingNumber value="2" amount={2} />);
    expect(container).toHaveTextContent('2');
    expect(container.querySelector('.motion-digit')).toBeNull();
    enableMotion();
    rerender(<RollingNumber value="–" amount={null} />);
    expect(container.querySelector('.motion-digit')).toBeNull();
  });
});

describe('DecodeText', () => {
  it('locks letters from the left and keeps spaces and punctuation', () => {
    expect(scrambleText('Oi, tudo', 1, 3)).toBe('Oi, tudo');
    const half = scrambleText('Oi, tudo', 0.5, 3);
    expect(half.slice(0, 4)).toBe('Oi, ');
    expect(half).toHaveLength(8);
  });

  it('settles on the real text, which stays readable throughout', () => {
    vi.useFakeTimers();
    enableMotion();
    const { container } = render(<DecodeText text="Not found" />);
    act(() => { vi.advanceTimersByTime(200); });
    expect(container.querySelector('[aria-hidden="true"]')).not.toBeNull();
    expect(screen.getByText('Not found')).toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(800); });
    expect(container.querySelector('[aria-hidden="true"]')).toBeNull();
  });
});

describe('state icons', () => {
  it('marks the copy icon as copied', () => {
    const { container, rerender } = render(<CopyIcon copied={false} />);
    expect(container.firstElementChild).toHaveAttribute('data-copied', 'false');
    rerender(<CopyIcon copied />);
    expect(container.firstElementChild).toHaveAttribute('data-copied', 'true');
  });

  it('draws the check only when the work is done', () => {
    const { container, rerender } = render(<ProgressCheck state="pending" />);
    expect(container.querySelector('path')).toBeNull();
    rerender(<ProgressCheck state="done" />);
    expect(container.querySelector('path')).not.toBeNull();
  });
});

describe('SlidingHighlight', () => {
  function Tabs({ active }: { active: string | null }): React.ReactElement {
    return (
      <div>
        <SlidingHighlight activeSelector="[aria-current='page']" className="bg-brand" />
        {['a', 'b'].map((tab) => (
          <a
            key={tab}
            href={`#${tab}`}
            aria-current={tab === active ? 'page' : undefined}
            ref={(node) => {
              if (node === null) return;
              Object.defineProperties(node, { offsetLeft: { value: tab === 'a' ? 0 : 80 }, offsetWidth: { value: 70 } });
            }}
          >
            {tab}
          </a>
        ))}
      </div>
    );
  }

  it('moves to the active tab and hides when there is none', async () => {
    const { container, rerender } = render(<Tabs active="a" />);
    const highlight = container.querySelector<HTMLElement>('[data-sliding-highlight]');
    expect(highlight?.style.opacity).toBe('1');
    rerender(<Tabs active="b" />);
    await vi.waitFor(() => expect(highlight?.style.transform).toContain('translate(80px'));
    expect(highlight?.style.transitionProperty).toContain('transform');
    rerender(<Tabs active={null} />);
    await vi.waitFor(() => expect(highlight?.style.opacity).toBe('0'));
  });
});
