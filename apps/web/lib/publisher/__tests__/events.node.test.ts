import { beforeEach, describe, expect, it, vi } from 'vitest';

const trackApiEvent = vi.fn();
const trackApiEventAs = vi.fn();

vi.mock('@/lib/analytics', () => ({
  trackApiEvent: (...args: unknown[]) => trackApiEvent(...args),
  trackApiEventAs: (...args: unknown[]) => trackApiEventAs(...args),
}));

import {
  classifiedFailureFields,
  partialFailureProperties,
  providerFailedProperties,
  publishFailedProperties,
  nativeHandoffProperties,
  publishTrackingContext,
  trackPublishEvent,
} from '@/lib/publisher/events';
import { makeSchedule, makeSlot } from './helpers';

describe('trackPublishEvent', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('attributes the event to the user when the properties name one', () => {
    trackPublishEvent('video_published', { user_id: 'user-1', slotId: 's' });
    expect(trackApiEventAs).toHaveBeenCalledWith('user-1', 'video_published', { user_id: 'user-1', slotId: 's' });
    expect(trackApiEvent).not.toHaveBeenCalled();
  });

  it.each([[{}], [{ user_id: '' }], [{ user_id: 'unknown' }], [{ user_id: 7 }]])('falls back to the server identity for %j', (properties) => {
    trackPublishEvent('video_published', properties);
    expect(trackApiEvent).toHaveBeenCalledWith('video_published', properties);
    expect(trackApiEventAs).not.toHaveBeenCalled();
  });
});

describe('publish event properties', () => {
  it('names the slot, the owner, the schedule and the persona', () => {
    expect(publishTrackingContext(makeSlot())).toEqual({
      slotId: 'slot-1',
      user_id: 'user-1',
      schedule_id: 'schedule-1',
      persona_id: 'persona-1',
    });
  });

  it('names the video, the url, the publish time and the privacy of a native hand-off', () => {
    const slot = makeSlot({ youtubePrivacy: 'public' });
    expect(nativeHandoffProperties(slot, {
      provider: 'youtube',
      native: { remoteId: 'vid-9', remoteUrl: 'https://www.youtube.com/watch?v=vid-9', publishAt: '2026-12-15T15:00:00.000Z', privacy: 'public' },
    })).toMatchObject({
      slotId: 'slot-1',
      provider: 'youtube',
      videoId: 'vid-9',
      remoteUrl: 'https://www.youtube.com/watch?v=vid-9',
      publishAt: '2026-12-15T15:00:00.000Z',
      privacy: 'public',
    });
  });

  it('omits blank identity values', () => {
    const slot = makeSlot({ userId: null, schedule: makeSchedule({ id: null, personaId: null }) });
    expect(publishTrackingContext(slot)).toEqual({ slotId: 'slot-1' });
  });

  it('a provider failure carries the status, the classified code and only the scrubbed detail, never the message', () => {
    const properties = providerFailedProperties(makeSlot(), {
      provider: 'bluesky',
      status: null,
      message: 'denied by upstream',
      code: 'retries_exhausted',
      terminal: true,
      attempts: 3,
      detail: 'video processing error: Failed to process video token=secret-token-value',
    });
    expect(properties).toMatchObject({
      provider: 'bluesky',
      status_code: null,
      reason: 'retries_exhausted',
      error_code: 'retries_exhausted',
      terminal: true,
      attempts: 3,
      detail: 'video processing error: Failed to process video token=[redacted]',
    });
    expect(JSON.stringify(properties)).not.toContain('denied');
    expect(JSON.stringify(properties)).not.toContain('secret-token-value');
    const uncoded = providerFailedProperties(makeSlot(), {
      provider: 'youtube',
      status: 503,
      message: 'upstream body',
      code: '',
      terminal: false,
      attempts: 1,
    });
    expect(uncoded).toMatchObject({ provider: 'youtube', status_code: 503, reason: 'Error', terminal: false, attempts: 1 });
    expect(JSON.stringify(uncoded)).not.toContain('upstream body');
    const empty = providerFailedProperties(makeSlot(), { provider: '', status: null, message: '', code: '', terminal: false, attempts: 0 });
    expect(empty).toMatchObject({ provider: 'unknown', status_code: null, reason: 'Error', terminal: false, attempts: 0 });
    expect(empty).not.toHaveProperty('detail');
    expect(uncoded).not.toHaveProperty('detail');
  });

  it('sends only the classified code and provider, never the provider text, and treats a missing code as transient', () => {
    expect(
      classifiedFailureFields([
        { status: 'retrying', code: 'upload_limit', provider: 'youtube' },
      ]),
    ).toEqual({
      error_code: 'upload_limit',
      failed_provider: 'youtube',
    });
    expect(classifiedFailureFields([{ status: 'failed', code: null, provider: '' }])).toEqual({
      error_code: 'transient',
      failed_provider: 'unknown',
    });
  });

  it('a retryable event classifies the retrying outcome, never a carried terminal failure', () => {
    const outcomes = [
      { status: 'failed', code: 'upload_limit', provider: 'youtube' },
      { status: 'retrying', code: 'transient', provider: 'instagram' },
      { status: 'retrying', code: 'provider_unavailable', provider: 'threads' },
    ];
    expect(classifiedFailureFields(outcomes, true)).toEqual({
      error_code: 'transient',
      failed_provider: 'instagram',
    });
    expect(classifiedFailureFields(outcomes, false)).toEqual({
      error_code: 'upload_limit',
      failed_provider: 'youtube',
    });
    expect(classifiedFailureFields([{ status: 'failed', code: 'upload_limit', provider: 'youtube' }], true)).toEqual({
      error_code: 'upload_limit',
      failed_provider: 'youtube',
    });
  });

  it('a publish failure keeps its extra fields and falls back to Error', () => {
    expect(publishFailedProperties(makeSlot(), '', { retryable: true, attempts: 2 })).toMatchObject({
      reason: 'Error',
      retryable: true,
      attempts: 2,
    });
  });

  it('a partial failure names the failed providers and their classified codes, never the provider text', () => {
    const carried = [
      { status: 'failed', code: 'upload_limit', provider: 'youtube' },
      { status: 'published', code: null, provider: 'bluesky' },
    ];
    expect(partialFailureProperties(makeSlot(), ['youtube'], ['bluesky'], carried)).toMatchObject({
      failed_providers: ['youtube'],
      published_providers: ['bluesky'],
      reason: 'youtube',
      error_code: 'upload_limit',
      failed_provider: 'youtube',
      failed_provider_errors: ['youtube:upload_limit'],
    });
    const several = partialFailureProperties(makeSlot(), ['youtube', 'mastodon'], [], [
      { status: 'failed', code: 'upload_limit', provider: 'youtube' },
      { status: 'failed', code: null, provider: 'mastodon' },
      { status: 'failed', code: 'token_expired', provider: 'youtube' },
    ]);
    expect(several.reason).toBe('youtube,mastodon');
    expect(several.error_code).toBe('upload_limit');
    expect(several.failed_provider_errors).toEqual([
      'youtube:upload_limit',
      'mastodon:transient',
      'youtube:token_expired',
    ]);
    const unmatched = partialFailureProperties(makeSlot(), ['youtube', ''], [], []);
    expect(unmatched.error_code).toBe('transient');
    expect(unmatched.failed_provider).toBe('youtube');
    expect(unmatched.failed_provider_errors).toEqual(['youtube:transient', 'unknown:transient']);
    const empty = partialFailureProperties(makeSlot(), [], [], []);
    expect(empty.reason).toBe('partial_failure');
    expect(empty).not.toHaveProperty('error_code');
    expect(empty.failed_provider_errors).toEqual([]);
  });
});
