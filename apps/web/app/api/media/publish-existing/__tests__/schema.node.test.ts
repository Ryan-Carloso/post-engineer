import { describe, it, expect } from 'vitest';

import {
  INLINE_IMAGE_RETIRED_MESSAGE,
  imageProvidersIssue,
  checkPublishExistingSemantics,
  parsePublishExistingBody,
} from '../schema';

const PERSONA_ID = '33333333-3333-4333-8333-333333333333';
const ASAP_BODY = {
  personaId: PERSONA_ID,
  media: { kind: 'upload', uploadId: '22222222-2222-4222-8222-222222222222' },
  title: 'A walk in Porto',
  description: 'Walking the riverside at sunset.',
  publishing: {
    mode: 'asap',
    providers: ['youtube'],
    accounts: { youtube: ['UC1'] },
  },
  tags: ['porto'],
  privacyStatus: 'public',
  firstComment: 'Link in bio',
};

function scheduledBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    personaId: PERSONA_ID,
    media: { kind: 'upload', uploadId: '22222222-2222-4222-8222-222222222222' },
    title: 'Ready video',
    description: 'Edited outside, scheduled here.',
    publishing: {
      mode: 'scheduled',
      providers: ['youtube'],
      accounts: { youtube: ['UC1'] },
      schedule: { publishAt: '2026-11-20T18:00:00Z', timezone: 'UTC' },
    },
    tags: ['ready'],
    privacyStatus: 'public',
    firstComment: 'Link in bio',
    ...overrides,
  };
}

describe('parsePublishExistingBody', () => {
  it('parses an upload ASAP body', () => {
    const parsed = parsePublishExistingBody(ASAP_BODY);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value.media).toEqual({ kind: 'upload', uploadId: '22222222-2222-4222-8222-222222222222' });
      expect(parsed.value.publishing.mode).toBe('asap');
    }
  });

  it('accepts a caption of 5000 characters and refuses a longer one', () => {
    const accepted = parsePublishExistingBody({ ...ASAP_BODY, caption: 'c'.repeat(5000) });
    expect(accepted.ok).toBe(true);
    const refused = parsePublishExistingBody({ ...ASAP_BODY, caption: 'c'.repeat(5001) });
    expect(refused).toEqual({
      ok: false,
      issues: [expect.objectContaining({ field: 'caption', message: 'caption must be at most 5000 characters.' })],
    });
  });

  it('parses an upload scheduled body', () => {
    const parsed = parsePublishExistingBody(scheduledBody());
    expect(parsed.ok).toBe(true);
  });

  it.each([
    ['missing', undefined],
    ['blank', '   '],
    ['not a UUID', 'not-a-uuid'],
  ])('rejects personaId when %s, naming personaId', (_label, personaId) => {
    const parsed = parsePublishExistingBody({ ...ASAP_BODY, personaId });
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.issues).toContainEqual(expect.objectContaining({ field: 'personaId' }));
      expect(parsed.issues.find((issue) => issue.field === 'personaId')?.message).toContain('personaId');
    }
  });

  it('requires publishing.mode: a publish call never defaults to now or to later', () => {
    const { mode: _mode, ...publishing } = ASAP_BODY.publishing;
    const parsed = parsePublishExistingBody({ ...ASAP_BODY, publishing });
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.issues[0]?.field).toBe('publishing.mode');
  });

  it('rejects a schedule with daily times: one post is one instant', () => {
    const parsed = parsePublishExistingBody(
      scheduledBody({
        publishing: {
          mode: 'scheduled',
          providers: ['youtube'],
          accounts: { youtube: ['UC1'] },
          schedule: { publishAt: '2026-11-20T18:00:00Z', times: ['18:00', '20:00'], timezone: 'UTC' },
        },
      }),
    );
    expect(parsed.ok).toBe(false);
  });

  it('rejects an unknown media kind', () => {
    const parsed = parsePublishExistingBody({
      ...ASAP_BODY,
      media: { kind: 'carrier-pigeon', taskId: 'x' },
    });
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.issues[0]?.field).toBe('media.kind');
  });

  it('rejects a non-UUID upload id', () => {
    const parsed = parsePublishExistingBody(scheduledBody({ media: { kind: 'upload', uploadId: 'not-a-uuid' } }));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.issues[0]?.field).toBe('media.uploadId');
  });

  it('rejects a missing title', () => {
    const parsed = parsePublishExistingBody({ ...ASAP_BODY, title: undefined });
    expect(parsed.ok).toBe(false);
  });
});

describe('scheduleMode', () => {
  function checked(body: Record<string, unknown>) {
    const parsed = parsePublishExistingBody(body);
    if (!parsed.ok) return parsed;
    return checkPublishExistingSemantics(parsed.value);
  }

  it('defaults a scheduled post to site delivery', () => {
    const result = checked(scheduledBody());
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.publishing.schedule?.scheduleMode).toBe('site');
  });

  it('accepts site delivery for a native network', () => {
    const result = checked(scheduledBody({
      publishing: {
        mode: 'scheduled',
        providers: ['youtube'],
        accounts: { youtube: ['UC1'] },
        schedule: { publishAt: '2026-11-20T18:00:00Z', timezone: 'UTC', scheduleMode: 'site' },
      },
    }));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.publishing.schedule?.scheduleMode).toBe('site');
  });

  it('accepts site delivery when no selected network schedules natively', () => {
    const result = checked(scheduledBody({
      publishing: {
        mode: 'scheduled',
        providers: ['instagram'],
        accounts: { instagram: ['ig-1'] },
        schedule: { publishAt: '2026-11-20T18:00:00Z', timezone: 'UTC', scheduleMode: 'site' },
      },
      firstComment: 'Link in bio',
    }));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.publishing.schedule?.scheduleMode).toBe('site');
  });

  it('rejects native delivery for a new scheduled post', () => {
    const result = checked(scheduledBody({
      publishing: {
        mode: 'scheduled',
        providers: ['youtube'],
        accounts: { youtube: ['UC1'] },
        schedule: { publishAt: '2026-11-20T18:00:00Z', timezone: 'UTC', scheduleMode: 'native' },
      },
    }));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues).toContainEqual(expect.objectContaining({
        field: 'publishing.schedule.scheduleMode',
        message: "publishing.schedule.scheduleMode 'native' is no longer accepted: scheduled posts always publish from this site at publishAt. Omit scheduleMode or send 'site'.",
      }));
    }
  });

  it('rejects an unknown scheduleMode', () => {
    const result = checked(scheduledBody({
      publishing: {
        mode: 'scheduled',
        providers: ['youtube'],
        accounts: { youtube: ['UC1'] },
        schedule: { publishAt: '2026-11-20T18:00:00Z', timezone: 'UTC', scheduleMode: 'later' },
      },
    }));
    expect(result.ok).toBe(false);
  });
});

describe('checkPublishExistingSemantics', () => {
  it('accepts a valid upload ASAP body', () => {
    const parsed = parsePublishExistingBody(ASAP_BODY);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(checkPublishExistingSemantics(parsed.value).ok).toBe(true);
  });

  it('rejects a blank title at semantics and an over-long title at parse', () => {
    const blank = parsePublishExistingBody({ ...ASAP_BODY, title: '' });
    expect(blank.ok).toBe(true);
    if (blank.ok) {
      const checked = checkPublishExistingSemantics(blank.value);
      expect(checked.ok).toBe(false);
      if (!checked.ok) expect(checked.issues[0]?.field).toBe('title');
    }
    const long = parsePublishExistingBody({ ...ASAP_BODY, title: 'x'.repeat(101) });
    expect(long.ok).toBe(false);
    if (!long.ok) expect(long.issues[0]?.field).toBe('title');
  });

  it('rejects a blank description at semantics and an over-long description at parse', () => {
    const blank = parsePublishExistingBody({ ...ASAP_BODY, description: '   ' });
    expect(blank.ok).toBe(true);
    if (blank.ok) {
      const checked = checkPublishExistingSemantics(blank.value);
      expect(checked.ok).toBe(false);
      if (!checked.ok) expect(checked.issues[0]?.field).toBe('description');
    }
    const long = parsePublishExistingBody({ ...ASAP_BODY, description: 'x'.repeat(5001) });
    expect(long.ok).toBe(false);
    if (!long.ok) expect(long.issues[0]?.field).toBe('description');
  });

  it('rejects an unknown provider', () => {
    const parsed = parsePublishExistingBody({
      ...ASAP_BODY,
      publishing: { ...ASAP_BODY.publishing, providers: ['myspace'] },
    });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      const checked = checkPublishExistingSemantics(parsed.value);
      expect(checked.ok).toBe(false);
      if (!checked.ok) expect(checked.issues[0]?.field).toBe('publishing.providers');
    }
  });

  it('rejects ASAP with a schedule and scheduled without one', () => {
    const asapWithSchedule = parsePublishExistingBody({
      ...ASAP_BODY,
      publishing: {
        ...ASAP_BODY.publishing,
        schedule: { publishAt: '2026-11-20T18:00:00Z', timezone: 'UTC' },
      },
    });
    expect(asapWithSchedule.ok).toBe(true);
    if (asapWithSchedule.ok) expect(checkPublishExistingSemantics(asapWithSchedule.value).ok).toBe(false);

    const scheduledWithout = parsePublishExistingBody(scheduledBody());
    expect(scheduledWithout.ok).toBe(true);
    if (scheduledWithout.ok) {
      const noSchedule = { ...scheduledWithout.value, publishing: { ...scheduledWithout.value.publishing, schedule: undefined } };
      expect(checkPublishExistingSemantics(noSchedule).ok).toBe(false);
    }
  });

  it('imageProvidersIssue names every video-only network and accepts Ghost images', () => {
    expect(imageProvidersIssue(['instagram', 'youtube', '3speak'])?.message).toContain('youtube, 3speak take video');
    expect(imageProvidersIssue(['youtube'])?.message).toContain('youtube takes video');
    expect(imageProvidersIssue(['youtube', 'ghost'])?.message).toContain('youtube takes video');
    expect(imageProvidersIssue(['ghost'])).toBeNull();
    expect(imageProvidersIssue(['bluesky', 'ghost'])).toBeNull();
  });

  it('requires youtube tags and privacyStatus for ASAP, but not for scheduled', () => {
    const noTags = parsePublishExistingBody({ ...ASAP_BODY, tags: undefined, privacyStatus: undefined });
    expect(noTags.ok).toBe(true);
    if (noTags.ok) {
      const checked = checkPublishExistingSemantics(noTags.value);
      expect(checked.ok).toBe(false);
      if (!checked.ok) expect(checked.issues.map((issue) => issue.field)).toEqual(['tags', 'privacyStatus']);
    }
    const scheduledNoTags = parsePublishExistingBody(
      scheduledBody({ tags: undefined, privacyStatus: undefined }),
    );
    expect(scheduledNoTags.ok).toBe(true);
    if (scheduledNoTags.ok) expect(checkPublishExistingSemantics(scheduledNoTags.value).ok).toBe(true);
  });

  it('rejects an unknown privacyStatus on a scheduled post too, since it is stored on the slot', () => {
    const parsed = parsePublishExistingBody(scheduledBody({ privacyStatus: 'friends-only' }));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      const checked = checkPublishExistingSemantics(parsed.value);
      expect(checked.ok).toBe(false);
      if (!checked.ok) expect(checked.issues.map((issue) => issue.field)).toEqual(['privacyStatus']);
    }
    const unlisted = parsePublishExistingBody(scheduledBody({ privacyStatus: 'unlisted' }));
    if (unlisted.ok) expect(checkPublishExistingSemantics(unlisted.value).ok).toBe(true);
    expect(unlisted.ok).toBe(true);
  });

  it('rejects a blank pinterest board and leaves an omitted one to the default of the account', () => {
    const check = (board: { pinterestBoardId?: string }) => {
      const parsed = parsePublishExistingBody({
        ...ASAP_BODY,
        publishing: { mode: 'asap', providers: ['pinterest'], accounts: { pinterest: ['pin-1'] }, ...board },
      });
      if (!parsed.ok) throw new Error('the body did not parse');
      return checkPublishExistingSemantics(parsed.value);
    };
    expect(check({ pinterestBoardId: ' ' })).toMatchObject({ ok: false, issues: [{ field: 'publishing.pinterestBoardId' }] });
    expect(check({})).toMatchObject({ ok: true, value: { publishing: { pinterestBoardId: null } } });
  });
});

describe('inline images', () => {
  it('refuses media.kind image and names the signed upload flow', () => {
    const parsed = parsePublishExistingBody({
      ...ASAP_BODY,
      media: { kind: 'image', imageData: 'AAAA', contentType: 'image/jpeg' },
    });
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.issues).toEqual([{ ...parsed.issues[0], field: 'media.kind', message: INLINE_IMAGE_RETIRED_MESSAGE }]);
      expect(INLINE_IMAGE_RETIRED_MESSAGE).toContain('POST /api/videos/upload-url');
    }
  });
});

describe('first comment', () => {
  it('trims a first comment and passes it to the request', () => {
    const parsed = parsePublishExistingBody({ ...ASAP_BODY, firstComment: '  Link in bio  ' });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const checked = checkPublishExistingSemantics(parsed.value);
    expect(checked.ok && checked.value.firstComment).toBe('Link in bio');
  });

  it.each([undefined, null, '', '   '])(
    'rejects %j when a selected network posts a first comment',
    (value) => {
      const parsed = parsePublishExistingBody({ ...ASAP_BODY, firstComment: value });
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) return;
      const checked = checkPublishExistingSemantics(parsed.value);
      expect(checked.ok).toBe(false);
      if (checked.ok) return;
      expect(checked.issues).toEqual([
        expect.objectContaining({
          field: 'firstComment',
          message: 'firstComment is required: the selected networks post a first comment.',
        }),
      ]);
    },
  );

  it.each(['youtube', 'instagram', 'bluesky', 'linkedin', 'threads', 'telegram'] as const)(
    'rejects a post to %s without a first comment, naming the field',
    (provider) => {
      const parsed = parsePublishExistingBody({
        ...ASAP_BODY,
        publishing: { mode: 'asap', providers: [provider], accounts: { [provider]: ['account-1'] } },
        firstComment: undefined,
      });
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) return;
      const checked = checkPublishExistingSemantics(parsed.value);
      expect(checked.ok).toBe(false);
      if (checked.ok) return;
      expect(checked.issues).toContainEqual(
        expect.objectContaining({ field: 'firstComment', message: expect.stringContaining('firstComment is required') }),
      );
    },
  );

  it('rejects one comment network among networks that take none', () => {
    const parsed = parsePublishExistingBody({
      ...ASAP_BODY,
      publishing: { mode: 'asap', providers: ['fanvue', 'telegram'], accounts: { fanvue: ['rb-1'], telegram: ['tg-1'] } },
      firstComment: '   ',
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const checked = checkPublishExistingSemantics(parsed.value);
    expect(checked.ok).toBe(false);
    if (checked.ok) return;
    expect(checked.issues.map((issue) => issue.field)).toEqual(['firstComment']);
  });

  it.each([
    { providers: ['pinterest'], accounts: { pinterest: ['pin-1'] }, extra: { pinterestBoardId: 'b1' } },
    { providers: ['3speak'], accounts: { '3speak': ['sp-1'] }, extra: {} },
    { providers: ['fanvue'], accounts: { fanvue: ['fv-1'] }, extra: {} },
    { providers: ['facebook'], accounts: { facebook: ['fb-1'] }, extra: {} },
    {
      providers: ['pinterest', '3speak', 'fanvue'],
      accounts: { pinterest: ['pin-1'], '3speak': ['sp-1'], fanvue: ['fv-1'] },
      extra: { pinterestBoardId: 'b1' },
    },
  ])('accepts $providers without a first comment: those networks take none', ({ providers, accounts, extra }) => {
    const parsed = parsePublishExistingBody({
      ...ASAP_BODY,
      publishing: { mode: 'asap', providers, accounts, ...extra },
      firstComment: undefined,
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const checked = checkPublishExistingSemantics(parsed.value);
    expect(checked.ok).toBe(true);
    if (checked.ok) expect(checked.value.firstComment).toBeNull();
  });

  it('accepts a blank first comment on a scheduled pinterest post', () => {
    const parsed = parsePublishExistingBody(
      scheduledBody({
        publishing: {
          mode: 'scheduled',
          providers: ['pinterest'],
          accounts: { pinterest: ['pin-1'] },
          schedule: { publishAt: '2026-11-20T18:00:00Z', timezone: 'UTC' },
          pinterestBoardId: 'b1',
        },
        firstComment: '',
        privacyStatus: undefined,
      }),
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const checked = checkPublishExistingSemantics(parsed.value);
    expect(checked.ok).toBe(true);
    if (checked.ok) expect(checked.value.firstComment).toBeNull();
  });

  it('answers 400 data for a first comment over the limit, naming the field', () => {
    const parsed = parsePublishExistingBody({ ...ASAP_BODY, firstComment: 'x'.repeat(1001) });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const checked = checkPublishExistingSemantics(parsed.value);
    expect(checked.ok).toBe(false);
    if (checked.ok) return;
    expect(checked.issues).toEqual([expect.objectContaining({ field: 'firstComment' })]);
  });

  it('rejects a first comment that is not a string', () => {
    expect(parsePublishExistingBody({ ...ASAP_BODY, firstComment: 5 }).ok).toBe(false);
  });

  it('accepts the field even when a selected network cannot comment', () => {
    const parsed = parsePublishExistingBody({
      ...ASAP_BODY,
      publishing: { mode: 'asap', providers: ['youtube', 'pinterest'], accounts: { youtube: ['UC1'], pinterest: ['p1'] }, pinterestBoardId: 'b1' },
      firstComment: 'Link in bio',
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(checkPublishExistingSemantics(parsed.value).ok).toBe(true);
  });
});

describe('scriptId', () => {
  const SCRIPT_ID = '44444444-4444-4444-8444-444444444444';

  function checked(body: Record<string, unknown>) {
    const parsed = parsePublishExistingBody(body);
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.issues));
    return checkPublishExistingSemantics(parsed.value);
  }

  it('carries the script id of a video to the request', () => {
    const result = checked({ ...ASAP_BODY, scriptId: SCRIPT_ID });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.scriptId).toBe(SCRIPT_ID);
  });

  it('rejects a script id that is not a UUID at parse', () => {
    const parsed = parsePublishExistingBody({ ...ASAP_BODY, scriptId: 'script-1' });
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.issues[0]).toMatchObject({ field: 'scriptId' });
  });
});

describe('thumbnailUploadId', () => {
  const THUMBNAIL_ID = '33333333-3333-4333-8333-333333333333';

  function checked(body: Record<string, unknown>) {
    const parsed = parsePublishExistingBody(body);
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.issues));
    return checkPublishExistingSemantics(parsed.value);
  }

  it('carries the thumbnail upload id of a YouTube video to the request', () => {
    const result = checked({ ...ASAP_BODY, thumbnailUploadId: THUMBNAIL_ID });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.thumbnailUploadId).toBe(THUMBNAIL_ID);
  });

  it('leaves the thumbnail upload id undefined when the caller sends none', () => {
    const result = checked(ASAP_BODY);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.thumbnailUploadId).toBeUndefined();
  });

  it('rejects a thumbnail on a carousel even when it is a different upload', () => {
    const result = checked({
      ...ASAP_BODY,
      media: {
        kind: 'upload',
        uploadId: '22222222-2222-4222-8222-222222222222',
        uploadIds: ['22222222-2222-4222-8222-222222222222', '55555555-5555-4555-8555-555555555555'],
      },
      thumbnailUploadId: THUMBNAIL_ID,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues).toContainEqual(
        expect.objectContaining({ field: 'thumbnailUploadId', message: expect.stringContaining('carousel') }),
      );
    }
  });

  it('rejects a thumbnail upload id that is not a UUID at parse', () => {
    const parsed = parsePublishExistingBody({ ...ASAP_BODY, thumbnailUploadId: 'cover.png' });
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.issues[0]).toMatchObject({ field: 'thumbnailUploadId' });
  });

  it('rejects a thumbnail when YouTube is not among the providers, naming the field', () => {
    const result = checked({
      ...ASAP_BODY,
      publishing: { mode: 'asap', providers: ['instagram'], accounts: { instagram: ['ig-1'] } },
      thumbnailUploadId: THUMBNAIL_ID,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues).toContainEqual(expect.objectContaining({ field: 'thumbnailUploadId' }));
      expect(JSON.stringify(result.issues)).toContain('only applies to YouTube');
    }
  });

  it('rejects a thumbnail that is the video upload itself', () => {
    const result = checked({ ...ASAP_BODY, thumbnailUploadId: '22222222-2222-4222-8222-222222222222' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(JSON.stringify(result.issues)).toContain('different upload than the video');
  });

  it('accepts a thumbnail on a scheduled YouTube post', () => {
    const result = checked(scheduledBody({ thumbnailUploadId: THUMBNAIL_ID }));
    expect(result.ok).toBe(true);
  });
});

describe('carousel uploadIds', () => {
  const FIRST = '22222222-2222-4222-8222-222222222222';
  const SECOND = '55555555-5555-4555-8555-555555555555';

  function carouselBody(media: Record<string, unknown>, extra: Record<string, unknown> = {}): Record<string, unknown> {
    return { ...ASAP_BODY, media, ...extra };
  }

  it('accepts an ordered uploadIds list starting with uploadId', () => {
    const parsed = parsePublishExistingBody(carouselBody({ kind: 'upload', uploadId: FIRST, uploadIds: [FIRST, SECOND] }));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      const checked = checkPublishExistingSemantics(parsed.value);
      expect(checked.ok).toBe(true);
    }
  });

  it('rejects duplicate ids in uploadIds', () => {
    const parsed = parsePublishExistingBody(carouselBody({ kind: 'upload', uploadId: FIRST, uploadIds: [FIRST, FIRST] }));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      const checked = checkPublishExistingSemantics(parsed.value);
      expect(checked.ok).toBe(false);
      if (!checked.ok) expect(checked.issues.some((issue) => issue.field === 'media.uploadIds')).toBe(true);
    }
  });

  it('rejects uploadIds that do not start with uploadId', () => {
    const parsed = parsePublishExistingBody(carouselBody({ kind: 'upload', uploadId: FIRST, uploadIds: [SECOND, FIRST] }));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      const checked = checkPublishExistingSemantics(parsed.value);
      expect(checked.ok).toBe(false);
      if (!checked.ok) expect(checked.issues.some((issue) => issue.field === 'media.uploadIds')).toBe(true);
    }
  });

  it('rejects more than 10 uploadIds at parse time', () => {
    const ids = Array.from({ length: 11 }, (_, i) => `55555555-5555-4555-8555-5555555555${String(i).padStart(2, '0')}`);
    const parsed = parsePublishExistingBody(carouselBody({ kind: 'upload', uploadId: FIRST, uploadIds: [FIRST, ...ids] }));
    expect(parsed.ok).toBe(false);
  });

  it('rejects a thumbnail that is one of the carousel images', () => {
    const parsed = parsePublishExistingBody(
      carouselBody({ kind: 'upload', uploadId: FIRST, uploadIds: [FIRST, SECOND] }, { thumbnailUploadId: SECOND }),
    );
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      const checked = checkPublishExistingSemantics(parsed.value);
      expect(checked.ok).toBe(false);
      if (!checked.ok) expect(checked.issues.some((issue) => issue.field === 'thumbnailUploadId')).toBe(true);
    }
  });

  it('rejects scriptId with a multi-image carousel', () => {
    const parsed = parsePublishExistingBody(
      carouselBody({ kind: 'upload', uploadId: FIRST, uploadIds: [FIRST, SECOND] }, { scriptId: '66666666-6666-4666-8666-666666666666' }),
    );
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      const checked = checkPublishExistingSemantics(parsed.value);
      expect(checked.ok).toBe(false);
      if (!checked.ok) expect(checked.issues.some((issue) => issue.field === 'scriptId')).toBe(true);
    }
  });
});
