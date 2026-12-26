import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

const CALENDAR = { id: 'cal-1', name: 'Work', color: 'blue' as const, email: 'me@example.com' };

vi.mock('../calendar-provider', () => ({
  useCalendarConfig: () => ({ calendars: [CALENDAR] }),
  useCalendarEventActions: () => null,
}));

import { EventContextMenu } from '../event-context-menu';
import type { DetailedCalendarEvent } from '../calendar-types';

const EVENT: DetailedCalendarEvent = {
  id: 'e1',
  title: 'Standup',
  start: new Date(2030, 5, 1, 10, 0),
  end: new Date(2030, 5, 1, 11, 0),
  color: 'blue',
  calendarId: 'cal-1',
};

afterEach(() => {
  cleanup();
});

describe('EventContextMenu calendar submenu', () => {
  it('opens and closes the Block on calendar submenu by click with ARIA state', () => {
    render(<EventContextMenu event={EVENT} position={{ x: 10, y: 10 }} onClose={() => undefined} />);
    const trigger = screen.getByRole('button', { name: /Block on calendar/ });
    expect(trigger).toHaveAttribute('aria-haspopup', 'menu');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: /Work/ })).toBeInTheDocument();
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('button', { name: /Work/ })).not.toBeInTheDocument();
  });

  it('opens the submenu from the keyboard', () => {
    render(<EventContextMenu event={EVENT} position={{ x: 10, y: 10 }} onClose={() => undefined} />);
    const trigger = screen.getByRole('button', { name: /Block on calendar/ });
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
  });

  it('clears the pending close timeout on unmount', () => {
    const { unmount } = render(
      <EventContextMenu event={EVENT} position={{ x: 10, y: 10 }} onClose={() => undefined} />,
    );
    const trigger = screen.getByRole('button', { name: /Block on calendar/ });
    const clearSpy = vi.spyOn(globalThis, 'clearTimeout');
    fireEvent.mouseEnter(trigger.parentElement as HTMLElement);
    fireEvent.mouseLeave(trigger.parentElement as HTMLElement);
    unmount();
    expect(clearSpy).toHaveBeenCalled();
    clearSpy.mockRestore();
  });
});
