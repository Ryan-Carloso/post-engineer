import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  syncMediaExpiry,
  syncMediaExpiryWith,
  syncSlotMediaExpiry,
  syncSlotMediaExpiryWith,
  syncUploadExpiryWith,
} from '@/lib/dispatch/media-expiry';
import { alarmHarness } from '@/test/alarm-deps';

vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: () => ({ from: vi.fn() }) }));

const UPLOAD = '00000000-0000-4000-8000-0000000000a1';
const THUMB = '00000000-0000-4000-8000-0000000000a2';
const SLOT = '00000000-0000-4000-8000-0000000000b1';
const EXPIRES = '2030-01-08T00:00:00.000Z';

describe('syncMediaExpiryWith', () => {
  it('sets media:<kind>:<id> at the expiry with the expiry in ms as version', async () => {
    const h = alarmHarness({});
    expect(await syncMediaExpiryWith(h.deps, 'video_upload', UPLOAD, EXPIRES)).toBe('scheduled');
    expect(h.wakeup.set).toHaveBeenCalledWith(`media:video_upload:${UPLOAD}`, new Date(EXPIRES), Date.parse(EXPIRES));
  });

  it('gives a later expiry a higher version, so a late older write cannot move the alarm back', async () => {
    const h = alarmHarness({});
    await syncMediaExpiryWith(h.deps, 'video_upload', UPLOAD, '2030-01-02T00:00:00.000Z');
    await syncMediaExpiryWith(h.deps, 'video_upload', UPLOAD, '2030-01-03T00:00:00.000Z');
    const versions = h.wakeup.set.mock.calls.map((call) => (call as unknown as [string, Date, number])[2]);
    expect(versions[1]).toBeGreaterThan(versions[0]);
  });

  it('sets nothing without an expiry', async () => {
    const h = alarmHarness({});
    expect(await syncMediaExpiryWith(h.deps, 'slot_image', SLOT, null)).toBe('none');
    expect(await syncMediaExpiryWith(h.deps, 'slot_image', SLOT, 'not a date')).toBe('none');
    expect(h.wakeup.set).not.toHaveBeenCalled();
  });

  it('logs once and answers failed when the Worker is down, without throwing', async () => {
    const h = alarmHarness({}, { failWakeup: true });
    expect(await syncMediaExpiryWith(h.deps, 'video_upload', UPLOAD, EXPIRES)).toBe('failed');
    expect(h.warn).toHaveBeenCalledTimes(1);
  });
});

describe('syncSlotMediaExpiryWith', () => {
  it('after retain_slot_media, sets the alarm of the slot image at media_expires_at', async () => {
    const h = alarmHarness({
      scheduled_posts: { [SLOT]: { media_kind: 'image', media_ref: 'scheduled-media/u/x.jpg', media_expires_at: EXPIRES, thumbnail_upload_id: null } },
    });
    expect(await syncSlotMediaExpiryWith(h.deps, SLOT, null)).toBe('scheduled');
    expect(h.wakeup.set).toHaveBeenCalledWith(`media:slot_image:${SLOT}`, new Date(EXPIRES), Date.parse(EXPIRES));
  });

  it('after retain_slot_media, sets the slot media alarm plus the alarms of the reopened upload and thumbnail', async () => {
    const h = alarmHarness({
      scheduled_posts: { [SLOT]: { media_kind: 'upload', media_ref: UPLOAD, media_expires_at: EXPIRES, thumbnail_upload_id: THUMB } },
      video_uploads: {
        [UPLOAD]: { status: 'ready', expires_at: EXPIRES },
        [THUMB]: { status: 'ready', expires_at: '2030-01-09T00:00:00.000Z' },
      },
    });
    expect(await syncSlotMediaExpiryWith(h.deps, SLOT, null)).toBe('scheduled');
    expect(h.wakeup.set).toHaveBeenCalledWith(`media:video_upload:${UPLOAD}`, new Date(EXPIRES), Date.parse(EXPIRES));
    expect(h.wakeup.set).toHaveBeenCalledWith(
      `media:video_upload:${THUMB}`,
      new Date('2030-01-09T00:00:00.000Z'),
      Date.parse('2030-01-09T00:00:00.000Z'),
    );
    expect(h.wakeup.set).toHaveBeenCalledWith(`media:slot_image:${SLOT}`, new Date(EXPIRES), Date.parse(EXPIRES));
  });

  it('sets nothing for a retried slot (expiry cleared), a consumed upload or a missing slot', async () => {
    const h = alarmHarness({
      scheduled_posts: { [SLOT]: { media_kind: 'upload', media_ref: UPLOAD, media_expires_at: null, thumbnail_upload_id: null } },
      video_uploads: { [UPLOAD]: { status: 'consumed', expires_at: EXPIRES } },
    });
    expect(await syncSlotMediaExpiryWith(h.deps, SLOT, null)).toBe('none');
    expect(await syncSlotMediaExpiryWith(h.deps, 'missing', null)).toBe('none');
    expect(h.wakeup.set).not.toHaveBeenCalled();
  });

  it('never queries video_uploads with a legacy storage-path media_ref, but still arms the slot alarm', async () => {
    const h = alarmHarness({
      scheduled_posts: { [SLOT]: { media_kind: 'upload', media_ref: 'review-demo/1.mp4', media_expires_at: EXPIRES, thumbnail_upload_id: null } },
    });
    expect(await syncSlotMediaExpiryWith(h.deps, SLOT, null)).toBe('scheduled');
    expect(h.from).not.toHaveBeenCalledWith('video_uploads');
    expect(h.wakeup.set).toHaveBeenCalledTimes(1);
    expect(h.wakeup.set).toHaveBeenCalledWith(`media:slot_image:${SLOT}`, new Date(EXPIRES), Date.parse(EXPIRES));
    expect(h.warn).toHaveBeenCalledWith('[dispatch] media expiry alarm skipped: id is not a UUID', {
      kind: 'video_upload',
      id: 'review-demo/1.mp4',
    });
  });

  it('sets no alarm for a non-UUID media id, so no unparseable wakeup key is created', async () => {
    const h = alarmHarness({});
    expect(await syncMediaExpiryWith(h.deps, 'video_upload', 'review-demo/1.mp4', EXPIRES)).toBe('none');
    expect(await syncUploadExpiryWith(h.deps, 'review-demo/1.mp4', null)).toBe('none');
    expect(h.from).not.toHaveBeenCalled();
    expect(h.wakeup.set).not.toHaveBeenCalled();
    expect(h.warn).toHaveBeenCalledTimes(2);
  });

  it('logs and answers failed when the slot cannot be read', async () => {
    const h = alarmHarness({}, { readError: 'db down' });
    expect(await syncSlotMediaExpiryWith(h.deps, SLOT, null)).toBe('failed');
    expect(h.warn).toHaveBeenCalledTimes(1);
  });
});

describe('syncUploadExpiryWith', () => {
  it('re-arms an upload whose expiry moved past the fire, and never re-arms at or before it', async () => {
    const h = alarmHarness({ video_uploads: { [UPLOAD]: { status: 'pending', expires_at: EXPIRES } } });
    expect(await syncUploadExpiryWith(h.deps, UPLOAD, new Date('2030-01-01T00:00:00.000Z'))).toBe('scheduled');
    expect(await syncUploadExpiryWith(h.deps, UPLOAD, new Date(EXPIRES))).toBe('none');
    expect(h.wakeup.set).toHaveBeenCalledTimes(1);
  });
});

describe('interval mode', () => {
  const fetchSpy = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchSpy);
    fetchSpy.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('never calls the Worker when PUBLISH_DISPATCH is not wakeup', async () => {
    vi.stubEnv('PUBLISH_DISPATCH', 'interval');
    expect(await syncMediaExpiry('video_upload', UPLOAD, EXPIRES)).toBe('interval');
    expect(await syncSlotMediaExpiry(SLOT)).toBe('interval');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('answers failed instead of throwing when wakeup mode lacks its configuration', async () => {
    vi.stubEnv('PUBLISH_DISPATCH', 'wakeup');
    vi.stubEnv('WAKEUP_URL', '');
    expect(await syncMediaExpiry('video_upload', UPLOAD, EXPIRES)).toBe('failed');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('PUTs the alarm to the Worker in wakeup mode and survives a Worker error', async () => {
    vi.stubEnv('PUBLISH_DISPATCH', 'wakeup');
    vi.stubEnv('WAKEUP_URL', 'https://wakeup.example');
    vi.stubEnv('WAKEUP_API_TOKEN', 'token');
    vi.stubEnv('WAKEUP_SIGNING_SECRET', 'secret');
    fetchSpy.mockResolvedValueOnce(new Response('{}', { status: 200 }));
    expect(await syncMediaExpiry('video_upload', UPLOAD, EXPIRES)).toBe('scheduled');
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    const key = encodeURIComponent(`media:video_upload:${UPLOAD}`);
    expect(url).toBe(`https://wakeup.example/v1/wakeups/${key}`);
    expect(JSON.parse(String(init.body))).toEqual({ at: Date.parse(EXPIRES), version: Date.parse(EXPIRES) });

    fetchSpy.mockResolvedValueOnce(new Response('{}', { status: 502 }));
    expect(await syncMediaExpiry('video_upload', UPLOAD, EXPIRES)).toBe('failed');
  });
});
