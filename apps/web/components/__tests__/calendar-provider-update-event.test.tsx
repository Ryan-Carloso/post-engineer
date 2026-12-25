import '@testing-library/jest-dom/vitest';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';

import { CalendarProvider, useCalendar } from '../calendar-provider';
import type { DetailedCalendarEvent } from '../calendar-types';

const EVENT: DetailedCalendarEvent = {
  id: 'e1',
  title: 'Standup',
  start: new Date(2030, 5, 1, 10, 0),
  end: new Date(2030, 5, 1, 10, 0),
  color: 'blue',
};

describe('useCalendar updateEvent', () => {
  it('ignores an unknown event id without reporting an update', () => {
    const onEventUpdate = vi.fn();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <CalendarProvider defaultDate={new Date(2030, 5, 1)} defaultEvents={[EVENT]} onEventUpdate={onEventUpdate}>
        {children}
      </CalendarProvider>
    );
    const { result } = renderHook(() => useCalendar<DetailedCalendarEvent>(), { wrapper });
    act(() => {
      result.current.updateEvent({ ...EVENT, id: 'missing', title: 'Ghost' });
    });
    expect(onEventUpdate).not.toHaveBeenCalled();
    expect(result.current.events).toEqual([EVENT]);
  });
});
