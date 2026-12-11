import { describe, expect, it } from 'vitest';
import { slotDispatchState } from '../post-detail-dispatch';

describe('slotDispatchState', () => {
  it('shows a ready slot with no confirmed alarm as not scheduled', () => {
    expect(slotDispatchState({ status: 'ready', dispatchSetAt: null }, true)).toEqual({ scheduled: false });
    expect(slotDispatchState({ status: 'ready', dispatchSetAt: undefined }, true)).toEqual({ scheduled: false });
  });

  it('shows a ready slot whose alarm was confirmed as scheduled', () => {
    expect(slotDispatchState({ status: 'ready', dispatchSetAt: '2026-12-11T12:00:00.000Z' }, true)).toEqual({
      scheduled: true,
    });
  });

  it('keeps watching a publishing slot, whose watchdog alarm must be set', () => {
    expect(slotDispatchState({ status: 'publishing', dispatchSetAt: null }, true)).toEqual({ scheduled: false });
  });

  it.each(['published', 'awaiting_approval', 'failed', 'expired', 'cancelled'])(
    'says nothing about a %s slot, which has no alarm to set',
    (status) => {
      expect(slotDispatchState({ status, dispatchSetAt: null }, true)).toBeUndefined();
    },
  );

  it('says nothing in interval mode, where no alarm exists', () => {
    expect(slotDispatchState({ status: 'ready', dispatchSetAt: null }, false)).toBeUndefined();
  });
});
