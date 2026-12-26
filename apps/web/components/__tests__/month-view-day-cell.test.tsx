import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { enUS } from 'date-fns/locale';

vi.mock('../calendar-provider', () => ({
  useCalendarConfig: () => ({
    calendars: [],
    locale: enUS,
    timeZone: 'UTC',
  }),
}));
vi.mock('@/hooks/use-now', () => ({ useToday: () => null }));
vi.mock('../month-view-event-item', () => ({
  MonthViewEvent: (props: {
    isSelected?: boolean;
    isGhost?: boolean;
    isResizing?: boolean;
  }) => (
    <div
      data-testid="month-event"
      data-selected={String(props.isSelected)}
      data-ghost={String(props.isGhost)}
      data-resizing={String(props.isResizing)}
    />
  ),
}));

import { MonthViewDayCell } from '../month-view-day-cell';
import type { CalendarEvent } from '../calendar-types';

const EVENT: CalendarEvent = {
  id: 'e1',
  title: 'All day',
  start: new Date(2030, 5, 1),
  end: new Date(2030, 5, 1),
  isAllDay: true,
  color: 'blue',
};

function renderCell(props: { selectedEventId?: string; resizeEventId?: string; dragEventId?: string }) {
  return render(
    <MonthViewDayCell
      date={new Date(2030, 5, 1)}
      currentMonth={new Date(2030, 5, 1)}
      barSlots={[
        {
          type: 'event-bar',
          event: EVENT,
          colSpan: 1,
          isStart: true,
          roundedLeft: true,
          roundedRight: true,
        },
      ]}
      eventSlots={[]}
      totalEvents={1}
      {...props}
    />,
  );
}

afterEach(() => {
  cleanup();
});

describe('MonthViewDayCell single-column bars', () => {
  it('passes resize-aware selection and ghost state to a colSpan=1 bar', () => {
    renderCell({ resizeEventId: 'e1' });
    const bar = screen.getByTestId('month-event');
    expect(bar).toHaveAttribute('data-selected', 'true');
    expect(bar).toHaveAttribute('data-resizing', 'true');
    cleanup();
    renderCell({ dragEventId: 'e1' });
    expect(screen.getByTestId('month-event')).toHaveAttribute('data-ghost', 'true');
  });
});
