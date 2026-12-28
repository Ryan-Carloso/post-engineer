import '@testing-library/jest-dom/vitest';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import type { ScheduledSlot } from '@/lib/api';
import { I18nProvider } from '@/lib/i18n/provider';
import { ScheduleSection } from '../schedule-section';

function show(status: ScheduledSlot['status']): void {
  const slot: ScheduledSlot = { id: 's-1', scheduleId: 'sc-1', slotAt: '2026-12-26T10:00:00.000Z', status, title: null, description: null, publishedAt: null, error: null };
  render(<I18nProvider><ScheduleSection slot={slot} timezone="Europe/Lisbon" publishMode="asap" /></I18nProvider>);
}

describe('ScheduleSection', () => {
  it('says a waiting post goes out as soon as it is ready', () => {
    show('ready');
    expect(screen.queryByText('Europe/Lisbon')).not.toBeInTheDocument();
  });

  it('never says a published post is still to go out, even without a publish time', () => {
    show('published');
    expect(screen.getByText('Europe/Lisbon')).toBeInTheDocument();
  });
});
