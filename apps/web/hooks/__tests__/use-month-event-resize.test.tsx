import '@testing-library/jest-dom/vitest';
import { useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

import { useMonthEventResize } from '../use-month-event-resize';
import type { CalendarEvent } from '@/components/calendar-types';

const EVENT: CalendarEvent = {
  id: 'e1',
  title: 'All day',
  start: new Date(2030, 5, 1),
  end: new Date(2030, 5, 1),
  isAllDay: true,
};

let pointedDate = '2030-06-01';

function Harness({ onEventChange }: { onEventChange: (event: CalendarEvent) => void }) {
  const gridRef = useRef<HTMLDivElement>(null);
  const { handleResizePointerDown } = useMonthEventResize({
    gridRef,
    events: [EVENT],
    onEventChange,
  });
  return (
    <div ref={gridRef}>
      <div data-date="2030-06-01" />
      <div data-date="2030-06-02" />
      <button
        type="button"
        data-testid="resize"
        onPointerDown={(event) => handleResizePointerDown(event, EVENT, 'right')}
      />
    </div>
  );
}

function stubElementsFromPoint(): void {
  Object.defineProperty(document, 'elementsFromPoint', {
    writable: true,
    configurable: true,
    value: vi.fn(() => {
      const cell = document.querySelector(`[data-date="${pointedDate}"]`);
      return cell === null ? [] : [cell];
    }),
  });
}

function startResize(): void {
  fireEvent.pointerDown(screen.getByTestId('resize'), {
    pointerId: 1,
    pointerType: 'mouse',
    isPrimary: true,
    button: 0,
    clientX: 10,
    clientY: 10,
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('useMonthEventResize', () => {
  it('does not commit when the threshold is crossed but the dates did not change', () => {
    stubElementsFromPoint();
    const onEventChange = vi.fn();
    render(<Harness onEventChange={onEventChange} />);
    pointedDate = '2030-06-01';
    startResize();
    fireEvent(window, new PointerEvent('pointermove', { pointerId: 1, clientX: 30, clientY: 10 }));
    fireEvent(window, new PointerEvent('pointerup', { pointerId: 1, clientX: 30, clientY: 10 }));
    expect(onEventChange).not.toHaveBeenCalled();
  });

  it('commits a changed end date', () => {
    stubElementsFromPoint();
    const onEventChange = vi.fn();
    render(<Harness onEventChange={onEventChange} />);
    pointedDate = '2030-06-02';
    startResize();
    fireEvent(window, new PointerEvent('pointermove', { pointerId: 1, clientX: 30, clientY: 10 }));
    fireEvent(window, new PointerEvent('pointerup', { pointerId: 1, clientX: 30, clientY: 10 }));
    expect(onEventChange).toHaveBeenCalledWith(expect.objectContaining({
      id: 'e1',
      end: new Date(2030, 5, 2),
    }));
  });
});
