import { describe, expect, it } from 'vitest';
import {
  checkPublishExistingSemantics,
  imageProvidersIssue,
  INLINE_IMAGE_RETIRED_MESSAGE,
  mediaCapabilityIssue,
  parsePublishExistingBody,
} from '../schema';
import { IMAGE_PROVIDERS, SOCIAL_PROVIDERS } from '@/lib/contracts/providers';
import {
  PUBLISH_ACCOUNT_ID_MAX_LENGTH,
  PUBLISH_ACCOUNT_IDS_MAX,
  PUBLISH_BOARD_ID_MAX_LENGTH,
  PUBLISH_CAPTION_MAX_LENGTH,
  PUBLISH_IDEMPOTENCY_KEY_MAX_LENGTH,
  PUBLISH_PRIVACY_STATUS_MAX_LENGTH,
  PUBLISH_TAGS_MAX_COUNT,
  PUBLISH_TAGS_MAX_TOTAL_LENGTH,
  publishTagsTotalLength,
} from '@/lib/contracts/publish-limits';
import { ERROR_CODES } from '@/lib/error-codes';

const UPLOAD_ID = 'abcdef12-3333-4333-8333-abcdefabcdef';
const OTHER_ID = '44444444-4444-4444-8444-444444444444';
const PERSONA_ID = '11111111-2222-4333-8444-555555555555';
const SCHEDULE = { publishAt: '2026-12-01T20:00:00', timezone: 'UTC' };

type Input = Parameters<typeof checkPublishExistingSemantics>[0];

function issue(message: string, field?: string) {
  return { code: ERROR_CODES.VALIDATION_FAILED, message, field };
}

function body(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    media: { kind: 'upload', uploadId: UPLOAD_ID },
    title: 'Title',
    description: 'Description',
    personaId: PERSONA_ID,
    publishing: { mode: 'scheduled', providers: ['fanvue'], schedule: SCHEDULE },
    ...overrides,
  };
}

function input(overrides: Partial<Input> = {}): Input {
  return { ...(body() as Input), ...overrides };
}

function publishing(overrides: Partial<Input['publishing']> = {}): Input['publishing'] {
  return { mode: 'scheduled', providers: ['fanvue'], schedule: SCHEDULE, ...overrides };
}

function issuesOf(value: Input) {
  const checked = checkPublishExistingSemantics(value);
  return checked.ok ? [] : checked.issues;
}

function tagsAtTotalLengthLimit(): string[] {
  const commas = PUBLISH_TAGS_MAX_COUNT - 1;
  const lastTagLength = PUBLISH_TAGS_MAX_TOTAL_LENGTH - commas * 2;
  return [...Array.from({ length: commas }, () => 'a'), 'b'.repeat(lastTagLength)];
}

function accountIdsAtLimit(): string[] {
  return Array.from(
    { length: PUBLISH_ACCOUNT_IDS_MAX },
    (_, index) => `${'a'.repeat(PUBLISH_ACCOUNT_ID_MAX_LENGTH - 3)}${String(index).padStart(3, '0')}`,
  );
}

describe('parsePublishExistingBody issues', () => {
  it.each([null, 'text', ['a'], 7])('refuses a body that is %j', (value) => {
    expect(parsePublishExistingBody(value)).toEqual({ ok: false, issues: [issue('A JSON body is required.')] });
  });

  it('retires the inline image kind and refuses any other kind', () => {
    expect(parsePublishExistingBody(body({ media: { kind: 'image' } }))).toEqual({
      ok: false,
      issues: [issue(INLINE_IMAGE_RETIRED_MESSAGE, 'media.kind')],
    });
    expect(parsePublishExistingBody(body({ media: { kind: 'video' } }))).toEqual({
      ok: false,
      issues: [issue('media.kind must be upload or text.', 'media.kind')],
    });
  });

  it.each([undefined, null, 'upload', { kind: 3 }])('leaves media %j to the body schema', (media) => {
    const parsed = parsePublishExistingBody(body({ media }));
    expect(parsed.ok).toBe(false);
    expect(parsed.ok ? [] : parsed.issues.map((entry) => entry.message)).not.toContain('media.kind must be upload or text.');
  });

  it.each([
    [{ media: { kind: 'upload', uploadId: `x${UPLOAD_ID}` } }, 'uploadId must be a UUID.', 'media.uploadId'],
    [{ media: { kind: 'upload', uploadId: `${UPLOAD_ID}x` } }, 'uploadId must be a UUID.', 'media.uploadId'],
    [{ title: 't'.repeat(101) }, 'title must be at most 100 characters.', 'title'],
    [{ description: 'd'.repeat(5001) }, 'description must be at most 5000 characters.', 'description'],
    [{ personaId: undefined }, 'personaId is required: publish under a persona.', 'personaId'],
    [{ personaId: 'nope' }, 'personaId must be a persona id.', 'personaId'],
    [{ promptVersionId: 'nope' }, 'promptVersionId must be a UUID.', 'promptVersionId'],
    [{ thumbnailUploadId: 'nope' }, 'thumbnailUploadId must be a UUID.', 'thumbnailUploadId'],
    [{ scriptId: 'nope' }, 'scriptId must be a UUID.', 'scriptId'],
    [{ experimentAssignmentId: 'nope' }, 'experimentAssignmentId must be a UUID.', 'experimentAssignmentId'],
    [
      { publishing: publishing({ schedule: { publishAt: '', timezone: 'UTC' } }) },
      'publishing.schedule.publishAt is required.',
      'publishing.schedule.publishAt',
    ],
    [
      { publishing: publishing({ schedule: { publishAt: SCHEDULE.publishAt, timezone: '' } }) },
      'publishing.schedule.timezone is required.',
      'publishing.schedule.timezone',
    ],
  ])('names the field of %j', (overrides, message, field) => {
    expect(parsePublishExistingBody(body(overrides))).toEqual({ ok: false, issues: [issue(message, field)] });
  });

  it('accepts a title and description at their limits', () => {
    expect(parsePublishExistingBody(body({ title: 't'.repeat(100), description: 'd'.repeat(5000) })).ok).toBe(true);
  });

  it('rejects tags above the count and total length limits and accepts tags at the limit', () => {
    const tooMany = Array.from({ length: PUBLISH_TAGS_MAX_COUNT + 1 }, () => 'a');
    expect(parsePublishExistingBody(body({ tags: tooMany }))).toEqual({
      ok: false,
      issues: [issue(`tags accepts at most ${PUBLISH_TAGS_MAX_COUNT} tags.`, 'tags')],
    });
    const tooLong = ['x'.repeat(PUBLISH_TAGS_MAX_TOTAL_LENGTH + 1)];
    expect(parsePublishExistingBody(body({ tags: tooLong }))).toEqual({
      ok: false,
      issues: [issue(`tags must be at most ${PUBLISH_TAGS_MAX_TOTAL_LENGTH} characters in total.`, 'tags')],
    });
    const atLimit = tagsAtTotalLengthLimit();
    expect(atLimit).toHaveLength(PUBLISH_TAGS_MAX_COUNT);
    expect(publishTagsTotalLength(atLimit)).toBe(PUBLISH_TAGS_MAX_TOTAL_LENGTH);
    expect(parsePublishExistingBody(body({ tags: atLimit })).ok).toBe(true);
  });

  it('limits caption, privacyStatus and idempotencyKey and accepts values at the limits', () => {
    expect(parsePublishExistingBody(body({ caption: 'c'.repeat(PUBLISH_CAPTION_MAX_LENGTH + 1) }))).toEqual({
      ok: false,
      issues: [issue(`caption must be at most ${PUBLISH_CAPTION_MAX_LENGTH} characters.`, 'caption')],
    });
    expect(parsePublishExistingBody(body({ privacyStatus: 'p'.repeat(PUBLISH_PRIVACY_STATUS_MAX_LENGTH + 1) }))).toEqual({
      ok: false,
      issues: [issue(`privacyStatus must be at most ${PUBLISH_PRIVACY_STATUS_MAX_LENGTH} characters.`, 'privacyStatus')],
    });
    expect(parsePublishExistingBody(body({ idempotencyKey: 'k'.repeat(PUBLISH_IDEMPOTENCY_KEY_MAX_LENGTH + 1) }))).toEqual({
      ok: false,
      issues: [issue(`idempotencyKey must be at most ${PUBLISH_IDEMPOTENCY_KEY_MAX_LENGTH} characters.`, 'idempotencyKey')],
    });
    expect(
      parsePublishExistingBody(
        body({
          caption: 'c'.repeat(PUBLISH_CAPTION_MAX_LENGTH),
          privacyStatus: 'p'.repeat(PUBLISH_PRIVACY_STATUS_MAX_LENGTH),
          idempotencyKey: 'k'.repeat(PUBLISH_IDEMPOTENCY_KEY_MAX_LENGTH),
        }),
      ).ok,
    ).toBe(true);
  });

  it('limits the pinterest board id and accepts one at the limit', () => {
    expect(parsePublishExistingBody(body({ publishing: publishing({ pinterestBoardId: 'b'.repeat(PUBLISH_BOARD_ID_MAX_LENGTH + 1) }) }))).toEqual({
      ok: false,
      issues: [issue(`publishing.pinterestBoardId must be at most ${PUBLISH_BOARD_ID_MAX_LENGTH} characters.`, 'publishing.pinterestBoardId')],
    });
    expect(parsePublishExistingBody(body({ publishing: publishing({ pinterestBoardId: 'b'.repeat(PUBLISH_BOARD_ID_MAX_LENGTH) }) })).ok).toBe(true);
  });

  it('limits each provider account list and rejects blank or repeated account ids', () => {
    const accountsBody = (ids: string[]) => body({ publishing: publishing({ accounts: { youtube: ids } }) });
    const tooMany = accountIdsAtLimit();
    expect(parsePublishExistingBody(accountsBody([...tooMany, 'extra']))).toEqual({
      ok: false,
      issues: [issue(`publishing.accounts.youtube accepts at most ${PUBLISH_ACCOUNT_IDS_MAX} accounts.`, 'publishing.accounts.youtube')],
    });
    expect(parsePublishExistingBody(accountsBody(['a'.repeat(PUBLISH_ACCOUNT_ID_MAX_LENGTH + 1)]))).toEqual({
      ok: false,
      issues: [issue(`publishing.accounts.youtube entries must be at most ${PUBLISH_ACCOUNT_ID_MAX_LENGTH} characters.`, 'publishing.accounts.youtube')],
    });
    expect(parsePublishExistingBody(accountsBody(['UC1', ' UC1 ']))).toEqual({
      ok: false,
      issues: [issue('publishing.accounts.youtube must not repeat an account id.', 'publishing.accounts.youtube')],
    });
    expect(parsePublishExistingBody(accountsBody(['   ']))).toEqual({
      ok: false,
      issues: [issue('publishing.accounts.youtube entries must not be blank.', 'publishing.accounts.youtube')],
    });
    expect(tooMany.every((id) => id.length === PUBLISH_ACCOUNT_ID_MAX_LENGTH)).toBe(true);
    expect(parsePublishExistingBody(accountsBody(tooMany)).ok).toBe(true);
  });
});

describe('checkPublishExistingSemantics issues', () => {
  it('builds the request from a valid scheduled input', () => {
    expect(checkPublishExistingSemantics(input({ personaId: ` ${PERSONA_ID} `, description: ' Text ' }))).toEqual({
      ok: true,
      value: {
        media: { kind: 'upload', uploadId: UPLOAD_ID },
        title: 'Title',
        description: 'Text',
        personaId: PERSONA_ID,
        publishing: {
          mode: 'scheduled',
          providers: ['fanvue'],
          accounts: undefined,
          schedule: { ...SCHEDULE, scheduleMode: 'site' },
          pinterestBoardId: null,
        },
        tags: undefined,
        privacyStatus: undefined,
        caption: undefined,
        firstComment: null,
        promptVersionId: undefined,
        thumbnailUploadId: undefined,
        scriptId: undefined,
        experimentAssignmentId: undefined,
        idempotencyKey: undefined,
      },
    });
  });

  it('refuses a blank description', () => {
    expect(issuesOf(input({ description: '   ' }))).toEqual([
      issue('description must be a non-empty string: the publish copy for this video.', 'description'),
    ]);
  });

  it('ties the schedule to the publish mode', () => {
    expect(issuesOf(input({ publishing: publishing({ mode: 'asap' }) }))).toEqual([
      issue("publishing.schedule must not be set when publishing.mode is 'asap'.", 'publishing.schedule'),
    ]);
    expect(issuesOf(input({ publishing: publishing({ schedule: undefined }) }))).toEqual([
      issue("publishing.schedule is required when publishing.mode is 'scheduled'.", 'publishing.schedule'),
    ]);
    expect(issuesOf(input({ publishing: publishing({ mode: 'asap', schedule: undefined }) }))).toEqual([]);
  });

  it('keeps a prompt version for scheduled posts only', () => {
    expect(issuesOf(input({ promptVersionId: OTHER_ID }))).toEqual([]);
    expect(issuesOf(input({ promptRef: 'local:test@sha256:0000000000000000000000000000000000000000000000000000000000000000' }))).toEqual([]);
    expect(
      issuesOf(input({ promptVersionId: OTHER_ID, publishing: publishing({ mode: 'asap', schedule: undefined }) })),
    ).toEqual([
      issue(
        'promptVersionId only applies to scheduled posts: an immediate publish leaves no slot to measure.',
        'promptVersionId',
      ),
    ]);
    expect(
      issuesOf(input({ promptRef: 'local:test@sha256:0000000000000000000000000000000000000000000000000000000000000000', publishing: publishing({ mode: 'asap', schedule: undefined }) })),
    ).toEqual([
      issue('promptRef only applies to scheduled posts: an immediate publish leaves no slot to measure.', 'promptRef'),
    ]);
    expect(issuesOf(input({ promptVersionId: OTHER_ID, promptRef: 'local:test@sha256:0000000000000000000000000000000000000000000000000000000000000000' }))).toEqual([
      issue('Pass promptVersionId or promptRef, not both.', 'promptRef'),
    ]);
  });

  it('keeps a test assignment for scheduled YouTube posts only', () => {
    const youtube = publishing({ providers: ['youtube'] });
    expect(issuesOf(input({ experimentAssignmentId: OTHER_ID, publishing: youtube, firstComment: 'Link in bio' }))).toEqual([]);
    expect(
      issuesOf(input({ experimentAssignmentId: OTHER_ID, publishing: publishing({ providers: ['youtube'], mode: 'asap', schedule: undefined }) })),
    ).toContainEqual(
      issue('experimentAssignmentId only applies to scheduled posts: an immediate publish leaves no slot to measure.', 'experimentAssignmentId'),
    );
    expect(issuesOf(input({ experimentAssignmentId: OTHER_ID }))).toEqual([
      issue('experimentAssignmentId only applies to YouTube: add youtube to publishing.providers.', 'experimentAssignmentId'),
    ]);
  });

  it('normalizes trimmed provider names for experiment, Pinterest board and thumbnail checks', () => {
    expect(
      issuesOf(input({
        experimentAssignmentId: OTHER_ID,
        firstComment: 'Link in bio',
        publishing: publishing({ providers: [' youtube '] }),
      })),
    ).toEqual([]);
    expect(issuesOf(input({ publishing: publishing({ providers: [' pinterest '], pinterestBoardId: ' ' }) }))).toEqual([
      issue('Pinterest publishing needs a board: set publishing.pinterestBoardId.', 'publishing.pinterestBoardId'),
    ]);
    expect(
      issuesOf(input({ publishing: publishing({ providers: [' pinterest '], pinterestBoardId: 'b1' }) })),
    ).toEqual([]);
    expect(
      issuesOf(input({
        thumbnailUploadId: OTHER_ID,
        firstComment: 'Link in bio',
        publishing: publishing({ providers: [' youtube '] }),
      })),
    ).not.toContainEqual(
      issue('thumbnailUploadId only applies to YouTube: add youtube to publishing.providers.', 'thumbnailUploadId'),
    );
  });

  it('requires firstComment for Telegram like the other comment networks', () => {
    expect(issuesOf(input({ publishing: publishing({ providers: ['telegram'] }) }))).toContainEqual(
      issue('firstComment is required: the selected networks post a first comment.', 'firstComment'),
    );
  });

  it('needs an uploaded video for a script', () => {
    expect(issuesOf(input({ scriptId: OTHER_ID }))).toEqual([]);
    const image = { kind: 'image' as const, imageData: 'aGk=', contentType: 'image/png' as const };
    expect(issuesOf(input({ scriptId: OTHER_ID, media: image }))).toContainEqual(
      issue('scriptId needs a video: use media.kind upload.', 'scriptId'),
    );
    expect(issuesOf(input({ media: image }))).not.toContainEqual(
      issue('scriptId needs a video: use media.kind upload.', 'scriptId'),
    );
  });

  it('refuses a video-only network for an image', () => {
    const image = { kind: 'image' as const, imageData: 'aGk=', contentType: 'image/png' as const };
    const videoOnly = imageProvidersIssue(['youtube']);
    expect(videoOnly).toEqual(
      issue(`Images can be published to ${IMAGE_PROVIDERS.join(', ')} only; youtube takes video.`, 'publishing.providers'),
    );
    expect(imageProvidersIssue(['youtube', 'fanvue'])?.message).toContain('youtube, fanvue take video.');
    expect(imageProvidersIssue([...IMAGE_PROVIDERS])).toBeNull();
    expect(issuesOf(input({ media: image, publishing: publishing({ providers: ['youtube'] }) }))).toContainEqual(videoOnly);
  });

  it('refuses an unknown provider for an image', () => {
    expect(imageProvidersIssue(['myspace'])).toEqual(
      issue(
        `Invalid provider: "myspace". Use one of ${SOCIAL_PROVIDERS.join(', ')}.`,
        'publishing.providers',
      ),
    );
    expect(imageProvidersIssue([...IMAGE_PROVIDERS, 'myspace'])?.message).toContain('Invalid provider: "myspace"');
  });

  it('checks the thumbnail against the media and the networks', () => {
    const youtube = publishing({ providers: ['youtube'] });
    expect(issuesOf(input({ thumbnailUploadId: OTHER_ID }))).toEqual([
      issue('thumbnailUploadId only applies to YouTube: add youtube to publishing.providers.', 'thumbnailUploadId'),
    ]);
    expect(
      issuesOf(
        input({
          thumbnailUploadId: OTHER_ID,
          media: { kind: 'image', imageData: 'aGk=', contentType: 'image/png' },
          publishing: youtube,
        }),
      ),
    ).toContainEqual(issue('thumbnailUploadId needs a video: use media.kind upload.', 'thumbnailUploadId'));
    const same = issue('thumbnailUploadId must be a different upload than the video.', 'thumbnailUploadId');
    expect(issuesOf(input({ thumbnailUploadId: UPLOAD_ID.toUpperCase(), publishing: youtube }))).toContainEqual(same);
    expect(
      issuesOf(input({ thumbnailUploadId: OTHER_ID, publishing: youtube })),
    ).not.toContainEqual(same);
  });

  it('needs tags and a privacy status for an immediate YouTube publish', () => {
    const asap = publishing({ mode: 'asap', providers: ['youtube'], schedule: undefined });
    const tags = issue('Video tags are required', 'tags');
    const privacy = issue('Invalid privacy status. Use "public", "private" or "unlisted"', 'privacyStatus');

    expect(issuesOf(input({ publishing: asap }))).toEqual(expect.arrayContaining([tags, privacy]));
    expect(issuesOf(input({ publishing: asap, tags: [] }))).toContainEqual(tags);
    expect(issuesOf(input({ publishing: asap, tags: ['a'], privacyStatus: 'public' }))).not.toContainEqual(tags);
    expect(issuesOf(input({ publishing: publishing({ providers: ['youtube'] }) }))).not.toContainEqual(tags);
    expect(issuesOf(input({ privacyStatus: 'secret' }))).toEqual([privacy]);
  });
});


describe('text-only media', () => {
  const TEXT = { kind: 'text' as const };

  it('parses an exact { kind: text } media object', () => {
    expect(parsePublishExistingBody(body({ media: TEXT }))).toMatchObject({ ok: true, value: { media: TEXT } });
    expect(parsePublishExistingBody(body({ media: { kind: 'text', uploadId: UPLOAD_ID } }))).toEqual({
      ok: false,
      issues: [issue('Unrecognized key: "uploadId"', 'media')],
    });
    expect(parsePublishExistingBody(body({ media: { kind: 'text', imageData: 'aGk=' } })).ok).toBe(false);
  });

  it('publishes text to Blogger without a first comment or media', () => {
    const checked = checkPublishExistingSemantics(
      input({ media: TEXT, publishing: publishing({ mode: 'asap', schedule: undefined, providers: ['blogger'] }) }),
    );
    expect(checked.ok).toBe(true);
    if (checked.ok) expect(checked.value).toMatchObject({ media: TEXT, firstComment: null });
    expect(issuesOf(input({ media: TEXT, publishing: publishing({ providers: ['blogger'] }) }))).toEqual([]);
  });

  it('refuses text on a media provider and upload on a text-only provider', () => {
    expect(mediaCapabilityIssue('text', ['youtube', 'bluesky'])).toEqual(
      issue(
        'Text-only posts are not accepted by youtube, bluesky: use media.kind upload with a video or image.',
        'publishing.providers',
      ),
    );
    expect(issuesOf(input({ media: TEXT }))).toEqual([
      issue(
        'Text-only posts are not accepted by fanvue: use media.kind upload with a video or image.',
        'publishing.providers',
      ),
    ]);
    expect(issuesOf(input({ publishing: publishing({ providers: ['blogger'] }) }))).toEqual([
      issue('blogger publish text only: use media.kind text (no media upload).', 'media.kind'),
    ]);
  });

  it('refuses mixing text-only and media providers in either media kind', () => {
    const mixed = publishing({ providers: ['blogger', 'youtube'] });
    expect(issuesOf(input({ media: TEXT, publishing: mixed, firstComment: 'Link in bio' }))).toEqual([
      issue(
        'Text-only posts are not accepted by youtube: use media.kind upload with a video or image.',
        'publishing.providers',
      ),
    ]);
    expect(issuesOf(input({ publishing: mixed, firstComment: 'Link in bio' }))).toEqual([
      issue(
        'Cannot mix text-only providers (blogger) with media providers (youtube) in one post: select only text-only providers with media.kind text, or only media providers with media.kind upload.',
        'publishing.providers',
      ),
    ]);
  });
});
