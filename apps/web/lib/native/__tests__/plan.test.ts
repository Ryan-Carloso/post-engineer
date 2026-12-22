import { describe, expect, it } from 'vitest';
import { facebookKindOf, nativeTargetKind, planNative } from '@/lib/native/plan';

const NOW = new Date('2026-12-11T12:00:00.000Z');
const DAY_MS = 24 * 60 * 60 * 1000;

function at(days: number): Date {
  return new Date(NOW.getTime() + days * DAY_MS);
}

function plan(provider: string, mediaKind: string | null, slotAt: Date): string {
  return planNative({ provider, mediaKind, slotAt, now: NOW });
}

describe('planNative', () => {
  it('schedules a YouTube video on the network and leaves a YouTube image to the alarm', () => {
    expect(plan('youtube', 'upload', at(3))).toBe('native');
    expect(plan('youtube', 'video', at(3))).toBe('native');
    expect(plan('youtube', 'image', at(3))).toBe('alarm');
  });

  it('leaves a private or unlisted YouTube video to the alarm so publishAt cannot force it public', () => {
    expect(planNative({ provider: 'youtube', mediaKind: 'upload', slotAt: at(3), now: NOW, privacy: 'private' })).toBe('alarm');
    expect(planNative({ provider: 'youtube', mediaKind: 'upload', slotAt: at(3), now: NOW, privacy: 'unlisted' })).toBe('alarm');
    expect(planNative({ provider: 'youtube', mediaKind: 'upload', slotAt: at(3), now: NOW, privacy: 'public' })).toBe('native');
    expect(planNative({ provider: 'youtube', mediaKind: 'upload', slotAt: at(3), now: NOW, privacy: null })).toBe('native');
  });

  it('holds a public YouTube video on the site when scheduleMode is site', () => {
    expect(planNative({ provider: 'youtube', mediaKind: 'upload', slotAt: at(3), now: NOW, privacy: 'public', scheduleMode: 'site' })).toBe('alarm');
    expect(planNative({ provider: 'youtube', mediaKind: 'upload', slotAt: at(3), now: NOW, privacy: 'public', scheduleMode: 'native' })).toBe('native');
    expect(planNative({ provider: 'facebook', mediaKind: 'upload', slotAt: at(3), now: NOW, scheduleMode: 'site' })).toBe('alarm');
    expect(planNative({ provider: 'fanvue', mediaKind: 'upload', slotAt: at(3), now: NOW, scheduleMode: 'site' })).toBe('alarm');
  });

  it('schedules a Facebook video from 10 minutes to 6 months ahead', () => {
    expect(plan('facebook', 'upload', at(30))).toBe('native');
    expect(plan('facebook', 'upload', at(200))).toBe('alarm');
    expect(plan('facebook', 'upload', new Date(NOW.getTime() + 5 * 60 * 1000))).toBe('alarm');
  });

  it('schedules a Facebook feed post up to 30 days ahead', () => {
    expect(plan('facebook', null, at(20))).toBe('native');
    expect(plan('facebook', null, at(40))).toBe('alarm');
  });

  it('leaves a Facebook photo to the alarm', () => {
    expect(plan('facebook', 'image', at(1))).toBe('alarm');
  });

  it('schedules Fanvue within a year and leaves anything further ahead to the alarm', () => {
    expect(plan('fanvue', 'upload', at(30))).toBe('native');
    expect(plan('fanvue', 'upload', at(400))).toBe('alarm');
    expect(plan('fanvue', 'upload', at(-1))).toBe('alarm');
  });

  it('leaves a slot that is already due to the alarm so it publishes now', () => {
    expect(plan('youtube', 'upload', at(-1))).toBe('alarm');
    expect(plan('youtube', 'upload', NOW)).toBe('alarm');
  });

  it('leaves a Fanvue post inside the ten minute lead to the alarm', () => {
    expect(plan('fanvue', 'upload', new Date(NOW.getTime() + 5 * 60 * 1000))).toBe('alarm');
  });

  it('leaves every network without native scheduling to the alarm', () => {
    for (const provider of ['instagram', 'threads', 'linkedin', 'pinterest', 'telegram', 'bluesky', '3speak', 'rumble']) {
      expect(plan(provider, 'upload', at(1))).toBe('alarm');
    }
  });
});

describe('the native kind of a slot', () => {
  it('maps the media kind to the Facebook object it would create', () => {
    expect(facebookKindOf('upload')).toBe('video');
    expect(facebookKindOf('image')).toBe('photo');
    expect(facebookKindOf(null)).toBe('feed');
  });

  it('names the target kind the adapter expects', () => {
    expect(nativeTargetKind('upload')).toBe('video');
    expect(nativeTargetKind('image')).toBe('video');
    expect(nativeTargetKind(null)).toBe('feed');
  });
});
