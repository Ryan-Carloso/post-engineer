import '@testing-library/jest-dom/vitest';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { enUS } from 'date-fns/locale';

const selection = vi.hoisted(() => ({ inSelection: false }));

vi.mock('../calendar-provider', () => ({
  useCalendarConfig: () => ({
    calendars: [],
    hourCycle: 12,
    locale: enUS,
    timeZone: 'UTC',
  }),
  useIsEventInSelection: () => selection.inSelection,
  EventContentSlot: ({
    fallback,
    placement,
    timeLabel,
  }: {
    fallback: ReactNode;
    placement: string;
    timeLabel: string;
  }) => (
    <div data-placement={placement} data-time-label={timeLabel}>
      {fallback}
    </div>
  ),
}));

vi.mock('../event-series-scope-dialog', () => ({
  SeriesChangeDot: () => null,
}));

vi.mock('@/hooks/use-now', () => ({ useIsPast: () => false }));

import { MonthViewEvent } from '../month-view-event-item';
import type { DetailedCalendarEvent } from '../calendar-types';

function event(overrides: Partial<DetailedCalendarEvent> = {}): DetailedCalendarEvent {
  return {
    id: 'e1',
    title: 'Morning post',
    start: new Date(2030, 5, 1, 10, 0),
    end: new Date(2030, 5, 1, 11, 0),
    color: 'blue',
    ...overrides,
  };
}

const declined = event({
  participants: [{ email: 'me@example.com', self: true, response: 'declined' }],
});

describe('MonthViewEvent', () => {
  it('bar: title only, month-bar placement, click, key and context menu', () => {
    const onClick = vi.fn();
    const onContextMenu = vi.fn();
    render(
      <MonthViewEvent
        variant="bar"
        event={event()}
        roundedLeft={false}
        onClick={onClick}
        onContextMenu={onContextMenu}
      />,
    );
    const el = screen.getByRole('button', { name: /Morning post/ });
    expect(el).toHaveAttribute('data-event-id', 'e1');
    expect(el).toHaveAttribute('aria-pressed', 'false');
    expect(el.className).not.toContain('rounded-l-sm');
    expect(el.className).toContain('rounded-r-sm');
    expect(el.querySelector('[data-placement="month-bar"]')).not.toBeNull();
    expect(el.querySelector('[data-time-label=""]')).not.toBeNull();
    expect(screen.getByText('Morning post')).toBeInTheDocument();
    fireEvent.click(el);
    fireEvent.keyDown(el, { key: 'Enter' });
    fireEvent.contextMenu(el);
    expect(onClick).toHaveBeenCalledTimes(2);
    expect(onContextMenu).toHaveBeenCalledTimes(1);
  });

  it('bar: pointer down on an edge resizes, elsewhere drags, hover sets cursor', () => {
    const onDragPointerDown = vi.fn();
    const onResizePointerDown = vi.fn();
    render(
      <MonthViewEvent
        variant="bar"
        event={event()}
        onDragPointerDown={onDragPointerDown}
        onResizePointerDown={onResizePointerDown}
      />,
    );
    const el = screen.getByRole('button', { name: /Morning post/ });
    el.getBoundingClientRect = () =>
      ({ left: 0, width: 100, right: 100, top: 0, bottom: 20, height: 20, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
    fireEvent.pointerDown(el, { isPrimary: true, button: 0, clientX: 3 });
    expect(onResizePointerDown).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: 'e1' }), 'left');
    fireEvent.pointerDown(el, { isPrimary: true, button: 0, clientX: 97 });
    expect(onResizePointerDown).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ id: 'e1' }), 'right');
    fireEvent.pointerDown(el, { isPrimary: true, button: 0, clientX: 50 });
    expect(onDragPointerDown).toHaveBeenCalledTimes(1);
    fireEvent.mouseMove(el, { clientX: 3 });
    expect(el.style.getPropertyValue('--cursor')).toBe('col-resize');
    fireEvent.mouseMove(el, { clientX: 50 });
    expect(el.style.getPropertyValue('--cursor')).toBe('');
  });

  it('item: time and title, month-item placement, selected and approval tint', () => {
    render(
      <MonthViewEvent variant="item" event={event({ statusNote: 'Awaiting approval' })} />,
    );
    const el = screen.getByRole('button', { name: /Morning post/ });
    expect(el.querySelector('[data-placement="month-item"]')).not.toBeNull();
    expect(screen.getByText(/10/)).toBeInTheDocument();
    expect(screen.getByText('Morning post')).toBeInTheDocument();
    expect(el).toHaveAttribute('data-awaiting-approval', 'true');
    expect(el.className).toContain('hover:bg-accent');
    expect(el.className).toContain('bg-event-yellow-bg');
  });

  it('item: selection from the provider looks selected', () => {
    selection.inSelection = true;
    try {
      render(<MonthViewEvent variant="item" event={event()} />);
      const el = screen.getByRole('button', { name: /Morning post/ });
      expect(el).toHaveAttribute('aria-pressed', 'true');
      expect(el.className).toContain('bg-accent');
    } finally {
      selection.inSelection = false;
    }
  });

  it('declined: bar gets the dashed outline, item keeps a transparent accent', () => {
    const { unmount } = render(<MonthViewEvent variant="bar" event={declined} />);
    const bar = screen.getByRole('button', { name: /Morning post/ });
    expect(bar.className).toContain('border-dashed');
    expect(screen.getByText('Morning post').className).toContain('line-through');
    unmount();
    render(<MonthViewEvent variant="item" event={declined} />);
    const item = screen.getByRole('button', { name: /Morning post/ });
    expect(item.className).not.toContain('border-dashed');
    expect(item.querySelector('.bg-transparent')).not.toBeNull();
    expect(screen.getByText('Morning post').className).toContain('line-through');
  });

  it('ghost and dragging copies are hidden from keyboard and assistive tech', () => {
    const { container } = render(
      <>
        <MonthViewEvent variant="bar" event={event()} isGhost />
        <MonthViewEvent variant="item" event={event()} isDragging />
      </>,
    );
    const copies = container.querySelectorAll('[aria-hidden="true"]');
    expect(copies).toHaveLength(2);
    for (const copy of copies) {
      expect(copy).toHaveAttribute('tabindex', '-1');
      expect(copy).not.toHaveAttribute('data-event-id');
    }
  });
});
