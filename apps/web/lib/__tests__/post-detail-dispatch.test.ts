import { describe, expect, it } from 'vitest';
import { nativeYouTubePublishAt, slotDispatchState } from '../post-detail-dispatch';

const NONE = { scheduled: false, nativeYouTubeAt: null };

describe('slotDispatchState', () => {
  it('shows a ready slot whose alarm was never confirmed as not scheduled', () => {
    expect(slotDispatchState({ status: 'ready', dispatchSetAt: null }, true)).toEqual(NONE);
    expect(slotDispatchState({
      status: 'ready',
      dispatchSetAt: null,
      dispatchAt: '2026-12-15T15:00:00.000Z',
    }, true)).toEqual(NONE);
  });

  it('shows a ready slot whose alarm was confirmed as scheduled', () => {
    expect(slotDispatchState({ status: 'ready', dispatchSetAt: '2026-12-11T12:00:00.000Z' }, true)).toEqual({
      scheduled: true,
      nativeYouTubeAt: null,
    });
  });

  it('does not call a publishing slot unscheduled while its next event is still set', () => {
    expect(slotDispatchState({
      status: 'publishing',
      dispatchSetAt: null,
      dispatchAt: '2026-12-15T14:45:00.000Z',
    }, true)).toEqual({ scheduled: true, nativeYouTubeAt: null });
  });

  it('calls a publishing slot unscheduled only when it has no next event and no native hand-off', () => {
    expect(slotDispatchState({ status: 'publishing', dispatchSetAt: null, dispatchAt: null }, true)).toEqual(NONE);
  });

  it('names the YouTube time when the video is already scheduled there', () => {
    expect(slotDispatchState({
      status: 'publishing',
      dispatchSetAt: null,
      dispatchAt: null,
      nativeYouTubeAt: '2026-12-15T15:00:00.000Z',
    }, true)).toEqual({ scheduled: true, nativeYouTubeAt: '2026-12-15T15:00:00.000Z' });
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

describe('nativeYouTubePublishAt', () => {
  it('reads the publish time of a scheduled YouTube outcome', () => {
    expect(nativeYouTubePublishAt([
      { native: { network: 'facebook', status: 'scheduled', publishAt: '2026-12-15T15:00:00.000Z' } },
      { native: { network: 'youtube', status: 'scheduled', publishAt: '2026-12-15T18:00:00.000Z' } },
    ])).toBe('2026-12-15T18:00:00.000Z');
    expect(nativeYouTubePublishAt([{ native: { network: 'youtube', status: 'confirmed', publishAt: '2026-12-15T18:00:00.000Z' } }])).toBeNull();
    expect(nativeYouTubePublishAt(null)).toBeNull();
  });
});
