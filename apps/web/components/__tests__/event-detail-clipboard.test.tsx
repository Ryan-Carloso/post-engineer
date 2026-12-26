import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('../calendar-provider', () => ({
  useCalendarConfig: () => ({ conferenceProviders: [], contacts: [], rooms: [] }),
}));

import { EventDetailConferencing } from '../event-detail-conferencing';
import { EventDetailParticipants } from '../event-detail-participants';
import type { DetailedCalendarEvent } from '../calendar-types';

const EVENT: DetailedCalendarEvent = {
  id: 'e1',
  title: 'Standup',
  start: new Date(2030, 5, 1, 10, 0),
  end: new Date(2030, 5, 1, 11, 0),
  conference: { provider: 'zoom', url: 'https://zoom.example/j/1' },
  participants: [{ email: 'ana@example.com', name: 'Ana' }],
};

function stubClipboard(writeText: (text: string) => Promise<void>): void {
  Object.defineProperty(window.navigator, 'clipboard', {
    value: { writeText },
    writable: true,
    configurable: true,
  });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('event detail clipboard actions', () => {
  it('handles a rejected copy link without an unhandled rejection', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('denied'));
    stubClipboard(writeText);
    render(<EventDetailConferencing event={EVENT} />);
    const button = screen.getByRole('button', { name: 'Copy link' });
    fireEvent.click(button);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('https://zoom.example/j/1'));
    await Promise.resolve();
    expect(screen.getByRole('button', { name: 'Copy link' })).toBeInTheDocument();
  });

  it('handles a rejected copy email and shows feedback', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const writeText = vi.fn().mockRejectedValue(new Error('denied'));
    stubClipboard(writeText);
    render(<EventDetailParticipants event={EVENT} />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy ana@example.com' }));
    expect(await screen.findByRole('button', { name: 'Could not copy ana@example.com' })).toBeInTheDocument();
    expect(consoleError).toHaveBeenCalled();
  });

  it('confirms a copied email', async () => {
    stubClipboard(vi.fn().mockResolvedValue(undefined));
    render(<EventDetailParticipants event={EVENT} />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy ana@example.com' }));
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();
  });
});
