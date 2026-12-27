import '@testing-library/jest-dom/vitest';
import { useEffect } from 'react';
import { describe, expect, it } from 'vitest';
import { act, render, screen } from '@testing-library/react';

import {
  CalendarProvider,
  useCalendar,
  useCalendarSeriesScope,
  useCalendarViewSync,
} from '../calendar-provider';
import { getOccurrenceId } from '@/lib/recurrence';
import type { DetailedCalendarEvent } from '../calendar-types';

const SERIES: DetailedCalendarEvent = {
  id: 's1',
  title: 'Daily standup',
  start: new Date(2030, 5, 1, 10, 0),
  end: new Date(2030, 5, 1, 11, 0),
  recurrenceRule: { frequency: 'daily' },
};

const OCCURRENCE_ID = getOccurrenceId('s1', new Date(2030, 5, 1));

interface Api {
  selectedEventId: string | null;
  setSelectedEventIds: (ids: string[]) => void;
  editEvent: (event: DetailedCalendarEvent) => void;
  closeEventPopover: (eventId: string) => void;
  answer: ReturnType<typeof useCalendarSeriesScope>['answer'];
}

function Harness({ onReady }: { onReady: (api: Api) => void }) {
  const calendar = useCalendar<DetailedCalendarEvent>();
  const scope = useCalendarSeriesScope();
  const viewSync = useCalendarViewSync();
  useEffect(() => scope.registerDialog(), [scope.registerDialog]);
  onReady({
    selectedEventId: calendar.selectedEventId,
    setSelectedEventIds: calendar.setSelectedEventIds,
    editEvent: calendar.editEvent,
    closeEventPopover: viewSync.closeEventPopover,
    answer: scope.answer,
  });
  return <p data-testid="selected">{calendar.selectedEventId ?? 'none'}</p>;
}

describe('CalendarProvider series edit and closing details', () => {
  it('clears the remapped selection after saving a moved repeating occurrence', () => {
    let api: Api | null = null;
    render(
      <CalendarProvider defaultDate={new Date(2030, 5, 1)} defaultEvents={[SERIES]}>
        <Harness onReady={(value) => { api = value; }} />
      </CalendarProvider>,
    );
    if (api === null) throw new Error('harness not ready');
    const ready = api as Api;
    act(() => ready.setSelectedEventIds([OCCURRENCE_ID]));
    expect(screen.getByTestId('selected')).toHaveTextContent(OCCURRENCE_ID);
    act(() => {
      ready.editEvent({
        ...SERIES,
        id: OCCURRENCE_ID,
        start: new Date(2030, 6, 1, 10, 0),
        end: new Date(2030, 6, 1, 11, 0),
      });
    });
    act(() => ready.closeEventPopover(OCCURRENCE_ID));
    act(() => ready.answer({ action: 'save', scope: 'all' }));
    expect(screen.getByTestId('selected')).toHaveTextContent('none');
  });
});
