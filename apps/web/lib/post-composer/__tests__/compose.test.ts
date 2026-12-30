import { describe, expect, it, vi } from 'vitest';

import { emptyPersonaDefaultAccounts, type PersonaDefaultAccounts } from '@/lib/persona-publishing-accounts';
import {
  TITLE_MAX_LENGTH,
  buildSubmission,
  browserTimezone,
  createDraft,
  defaultPublishAt,
  mediaKindOf,
  mediaMaxBytes,
  missingSubmissionIssues,
  parseTags,
  planFileSelection,
  providersForMedia,
  publishAtBounds,
  resolveMediaContentType,
  type ComposerDraft,
} from '../compose';

const NOW = new Date('2026-12-01T00:00:00Z');

function draft(overrides: Partial<ComposerDraft> = {}): ComposerDraft {
  return {
    ...createDraft('Europe/Lisbon'),
    mediaKind: 'video',
    personaId: 'persona-1',
    accounts: { youtube: ['ch-1'] },
    title: 'A day in Lisbon',
    description: 'A short vlog about the city.',
    firstComment: 'First!',
    tags: 'vlog, lisbon',
    mode: 'scheduled',
    publishAt: '2026-12-02T20:00',
    ...overrides,
  };
}

function build(
  overrides: Partial<ComposerDraft> = {},
  bound: PersonaDefaultAccounts | null = null,
) {
  return buildSubmission(draft(overrides), { now: NOW, boundAccounts: bound });
}

describe('post-composer compose', () => {
  it('builds an asap video plan with the youtube fields', () => {
    const result = build({ mode: 'asap', caption: 'Watch the vlog' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plan.mode).toBe('asap');
    expect(result.plan.providers).toEqual(['youtube']);
    expect(result.plan.accounts).toEqual({ youtube: ['ch-1'] });
    expect(result.plan.caption).toBe('Watch the vlog');
    expect(result.plan.tags).toEqual(['vlog', 'lisbon']);
    expect(result.plan.privacyStatus).toBe('public');
    expect(result.plan.schedule).toBeNull();
  });

  it('carries the carousel image count into the plan and clamps it at 10', () => {
    const result = build({ mediaKind: 'image', mediaCount: 3, accounts: { instagram: ['ig-1'] } });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plan.mediaCount).toBe(3);
    const clamped = build({ mediaKind: 'image', mediaCount: 14, accounts: { instagram: ['ig-1'] } });
    expect(clamped.ok).toBe(true);
    if (!clamped.ok) return;
    expect(clamped.plan.mediaCount).toBe(10);
  });

  it('omits caption, tags and privacy from a scheduled plan', () => {
    const result = build({
      mode: 'scheduled',
      caption: 'A caption for the post',
      tags: 'vlog, lisbon',
      privacyStatus: 'private',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plan.caption).toBeNull();
    expect(result.plan.tags).toBeUndefined();
    expect(result.plan.privacyStatus).toBeUndefined();
  });

  it('requires tags for youtube only when publishing now', () => {
    const asap = build({ mode: 'asap', tags: '   ' });
    expect(asap.ok).toBe(false);
    if (!asap.ok) expect(asap.issues).toContainEqual({ field: 'tags', key: 'composer.validationTags' });

    const scheduled = build({ mode: 'scheduled', tags: '' });
    expect(scheduled.ok).toBe(true);
  });

  it('builds a scheduled plan with the wall clock and timezone', () => {
    const result = build({ mode: 'scheduled', publishAt: '2026-12-02T20:00' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plan.schedule).toEqual({
      publishAt: '2026-12-02T20:00',
      timezone: 'Europe/Lisbon',
      scheduleMode: 'site',
    });
  });

  it('always plans site delivery, even without a native network', () => {
    const result = build({ accounts: { instagram: ['ig-1'] } });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.plan.schedule?.scheduleMode).toBe('site');
  });

  it('rejects a publish time outside the 3h-30d window', () => {
    const tooSoon = build({ mode: 'scheduled', publishAt: '2026-12-01T01:00' });
    expect(tooSoon.ok).toBe(false);
    if (!tooSoon.ok) {
      expect(tooSoon.issues[0]).toMatchObject({ field: 'schedule', key: 'composer.validationSchedule' });
    }
    const tooFar = build({ mode: 'scheduled', publishAt: '2027-02-01T20:00' });
    expect(tooFar.ok).toBe(false);
  });

  it('requires media, accounts, a title and a description', () => {
    const result = build({ mediaKind: null, accounts: {}, title: ' ', description: '' });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.map((issue) => issue.field).sort()).toEqual(
      ['description', 'media', 'title'].sort(),
    );
  });

  it('rejects a title over the limit', () => {
    const result = build({ title: 'x'.repeat(TITLE_MAX_LENGTH + 1) });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues[0]).toMatchObject({ field: 'title', key: 'composer.validationTitleLong' });
      expect(result.issues[0].vars).toEqual({ count: TITLE_MAX_LENGTH });
    }
  });

  it('rejects an image on a video-only provider', () => {
    const result = build({ mediaKind: 'image', accounts: { youtube: ['ch-1'] } });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues).toContainEqual(
        expect.objectContaining({ field: 'accounts', key: 'composer.validationImageProviders' }),
      );
    }
  });

  it('rejects a video on Dev.to at entry and accepts an image', () => {
    const video = build({
      mediaKind: 'video',
      accounts: { devto: ['user-42'] },
      title: 'Article title',
      description: 'Article body',
      mode: 'asap',
      tags: '',
      firstComment: '',
    });
    expect(video.ok).toBe(false);
    if (!video.ok) {
      expect(video.issues).toContainEqual(
        expect.objectContaining({
          field: 'accounts',
          key: 'composer.validationVideoProviders',
          vars: { providers: expect.stringContaining('devto') },
        }),
      );
    }

    const image = build({
      mediaKind: 'image',
      accounts: { devto: ['user-42'] },
      title: 'Article title',
      description: 'Article body',
      mode: 'scheduled',
      publishAt: '2026-12-02T20:00',
    });
    expect(image.ok).toBe(true);
    if (image.ok) {
      expect(image.plan.providers).toEqual(['devto']);
      expect(image.plan.accounts).toEqual({ devto: ['user-42'] });
    }
  });

  it('keeps only the persona bound accounts and fails when the persona has none', () => {
    const bound = emptyPersonaDefaultAccounts();
    const result = buildSubmission(
      draft({ personaId: 'p-1', accounts: { youtube: ['ch-1', 'ch-2'] }, mode: 'asap' }),
      { now: NOW, boundAccounts: bound },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues).toContainEqual({ field: 'persona', key: 'composer.validationPersonaAccounts' });
    }

    bound.youtube = ['ch-2'];
    const filtered = buildSubmission(
      draft({ personaId: 'p-1', accounts: { youtube: ['ch-1', 'ch-2'] }, mode: 'asap' }),
      { now: NOW, boundAccounts: bound },
    );
    expect(filtered.ok).toBe(true);
    if (filtered.ok) expect(filtered.plan.accounts).toEqual({ youtube: ['ch-2'] });
  });

  it('requires exactly one pinterest account and a board', () => {
    const twoAccounts = build({ accounts: { pinterest: ['p-1', 'p-2'] } });
    expect(twoAccounts.ok).toBe(false);
    if (!twoAccounts.ok) {
      expect(twoAccounts.issues).toContainEqual({ field: 'board', key: 'composer.validationPinterestSingle' });
    }

    const noBoard = build({ accounts: { pinterest: ['p-1'] } });
    expect(noBoard.ok).toBe(false);
    if (!noBoard.ok) {
      expect(noBoard.issues).toContainEqual({ field: 'board', key: 'composer.validationBoard' });
    }

    const withBoard = build({ accounts: { pinterest: ['p-1'] }, pinterestBoardId: 'board-1' });
    expect(withBoard.ok).toBe(true);
    if (withBoard.ok) expect(withBoard.plan.pinterestBoardId).toBe('board-1');
  });

  it('resolves the media type from the MIME type or the extension', () => {
    expect(resolveMediaContentType({ type: 'video/mp4', name: 'clip' })).toBe('video/mp4');
    expect(resolveMediaContentType({ type: '', name: 'clip.MOV' })).toBe('video/quicktime');
    expect(resolveMediaContentType({ type: '', name: 'photo.jpeg' })).toBe('image/jpeg');
    expect(resolveMediaContentType({ type: '', name: 'notes.txt' })).toBeNull();
    expect(mediaKindOf('image/png')).toBe('image');
    expect(mediaKindOf('video/quicktime')).toBe('video');
    expect(mediaMaxBytes('image/png')).toBe(8 * 1024 * 1024);
    expect(mediaMaxBytes('video/mp4')).toBe(200 * 1024 * 1024);
  });

  it('limits image posts to the image providers', () => {
    expect(providersForMedia('image')).toEqual([
      'instagram',
      'bluesky',
      'linkedin',
      'threads',
      'facebook',
      'pinterest',
      'telegram',
      'tumblr',
      'ghost',
      'wordpress',
      'mastodon',
      'devto',
      'hashnode',
    ]);
    expect(providersForMedia('video')).toContain('youtube');
    expect(providersForMedia('text')).toEqual(['blogger']);
  });

  it('parses tags with commas and new lines, without duplicates', () => {
    expect(parseTags(' a, b\nc ,, a ')).toEqual(['a', 'b', 'c']);
  });

  it('keeps the publish time inside the visible bounds', () => {
    const bounds = publishAtBounds(NOW, 'UTC');
    expect(bounds.min).toBe('2026-12-01T03:00');
    expect(bounds.max).toBe('2026-12-31T00:00');
    expect(defaultPublishAt(NOW, 'UTC')).toBe('2026-12-02T00:00');
  });

  it('rejects a description over the limit', () => {
    const result = build({ description: 'x'.repeat(5001) });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues).toContainEqual(
        expect.objectContaining({ field: 'description', key: 'composer.validationDescriptionLong' }),
      );
      expect(result.issues[0].vars).toEqual({ count: 5000 });
    }
  });

  it('rejects an invalid timezone', () => {
    const result = build({ timezone: 'Not/AZone' });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues).toContainEqual({ field: 'schedule', key: 'composer.validationTimezone' });
    }
  });

  it('rejects a publish time it cannot parse', () => {
    const result = build({ publishAt: 'not-a-date' });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues).toContainEqual(
        expect.objectContaining({ field: 'schedule', key: 'composer.validationSchedule' }),
      );
    }
  });

  it('returns empty bounds for a timezone it cannot convert', () => {
    expect(defaultPublishAt(NOW, 'Bogus/Zone')).toBe('');
    expect(publishAtBounds(NOW, 'Bogus/Zone')).toEqual({ min: '', max: '' });
  });

  it('falls back to UTC when the browser timezone is missing or unreadable', () => {
    const original = Intl;
    vi.stubGlobal(
      'Intl',
      Object.assign(Object.create(Intl), {
        DateTimeFormat: class {
          static supportedValuesOf(): string[] {
            return [];
          }
          resolvedOptions(): { timeZone?: string } {
            return { timeZone: '' };
          }
        },
      }),
    );
    try {
      expect(browserTimezone()).toBe('UTC');
    } finally {
      vi.stubGlobal('Intl', original);
    }
    vi.stubGlobal(
      'Intl',
      Object.assign(Object.create(Intl), {
        DateTimeFormat: class {
          static supportedValuesOf(): string[] {
            return [];
          }
          resolvedOptions(): { timeZone?: string } {
            return {};
          }
        },
      }),
    );
    try {
      expect(browserTimezone()).toBe('UTC');
    } finally {
      vi.stubGlobal('Intl', original);
    }
    vi.stubGlobal(
      'Intl',
      Object.assign(Object.create(Intl), {
        DateTimeFormat: class {
          resolvedOptions(): { timeZone?: string } {
            throw new Error('no intl');
          }
        },
      }),
    );
    try {
      expect(browserTimezone()).toBe('UTC');
    } finally {
      vi.stubGlobal('Intl', original);
    }
  });

  it('builds the full plan for an image post without youtube', () => {
    const result = build({
      mediaKind: 'image',
      accounts: { instagram: ['ig-1'] },
      mode: 'asap',
      caption: '  A caption  ',
      firstComment: '  First!  ',
      tags: 'vlog',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plan.caption).toBe('A caption');
    expect(result.plan.firstComment).toBe('First!');
    expect(result.plan.privacyStatus).toBeUndefined();
    expect(result.plan.pinterestBoardId).toBeNull();
    expect(result.plan.personaId).toBe('persona-1');
    expect(result.plan.schedule).toBeNull();
  });

  it('keeps caption null when blank', () => {
    const result = build({ mode: 'asap', caption: '   ' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plan.caption).toBeNull();
    expect(result.plan.firstComment).toBe('First!');
  });

  it('fails fast without a persona', () => {
    const result = build({ personaId: null });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues).toContainEqual({ field: 'persona', key: 'composer.validationPersona' });
    }
  });

  it('fails fast without a first comment on a comment network', () => {
    const result = build({ mode: 'asap', firstComment: '   ' });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues).toContainEqual({ field: 'firstComment', key: 'composer.validationFirstComment' });
    }
  });

  it('does not require a first comment when no selected network takes one', () => {
    const result = build({ accounts: { fanvue: ['f-1'] }, firstComment: '', mode: 'asap' });
    expect(result.ok).toBe(true);
  });

  it('resolves no content type for a file without an extension', () => {
    expect(resolveMediaContentType({ type: '', name: 'clip' })).toBeNull();
    expect(resolveMediaContentType({ type: 'application/octet-stream', name: 'clip.mp4' })).toBe('video/mp4');
  });
});

describe('post-composer compose timezones', () => {
  it('prepends UTC when the platform list omits it', async () => {
    vi.resetModules();
    const original = Intl;
    vi.stubGlobal(
      'Intl',
      Object.assign(Object.create(Intl), {
        supportedValuesOf: () => ['Europe/Lisbon'],
      }),
    );
    try {
      const mod = await import('../compose');
      expect(mod.TIMEZONES[0]).toBe('UTC');
      expect(mod.TIMEZONES).toContain('Europe/Lisbon');
    } finally {
      vi.stubGlobal('Intl', original);
      vi.resetModules();
    }
  });

  it('falls back to UTC only when the platform list is unavailable', async () => {
    vi.resetModules();
    const original = Intl;
    vi.stubGlobal(
      'Intl',
      Object.assign(Object.create(Intl), {
        supportedValuesOf: () => {
          throw new Error('no zones');
        },
      }),
    );
    try {
      const mod = await import('../compose');
      expect(mod.TIMEZONES).toEqual(['UTC']);
    } finally {
      vi.stubGlobal('Intl', original);
      vi.resetModules();
    }
  });
});


describe('post-composer compose text-only Blogger', () => {
  it('builds a text plan for Blogger without media, tags or a first comment', () => {
    const result = build({
      mediaKind: 'text',
      accounts: { blogger: ['blog-1'] },
      mode: 'asap',
      title: '  Porto notes  ',
      description: ' <p>Hello</p> ',
      caption: '',
      firstComment: '',
      tags: '',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plan).toMatchObject({
      mediaKind: 'text',
      providers: ['blogger'],
      accounts: { blogger: ['blog-1'] },
      title: 'Porto notes',
      description: '<p>Hello</p>',
      caption: null,
      tags: undefined,
      privacyStatus: undefined,
      firstComment: null,
      schedule: null,
    });
  });

  it('rejects text on a media provider and media on a text-only provider', () => {
    const textOnYoutube = build({
      mediaKind: 'text',
      accounts: { youtube: ['ch-1'] },
      firstComment: 'First!',
    });
    expect(textOnYoutube.ok).toBe(false);
    if (!textOnYoutube.ok) {
      expect(textOnYoutube.issues).toContainEqual({
        field: 'accounts',
        key: 'composer.validationTextProviders',
        vars: { providers: 'blogger' },
      });
    }

    const videoOnBlogger = build({
      mediaKind: 'video',
      accounts: { blogger: ['blog-1'] },
    });
    expect(videoOnBlogger.ok).toBe(false);
    if (!videoOnBlogger.ok) {
      expect(videoOnBlogger.issues).toContainEqual({
        field: 'accounts',
        key: 'composer.validationMediaForTextOnly',
        vars: { providers: 'blogger' },
      });
    }
  });

  describe('missingSubmissionIssues', () => {
    it('returns no issues for a complete draft', () => {
      expect(missingSubmissionIssues(draft(), { now: NOW, boundAccounts: null })).toEqual([]);
    });

    it('returns the buildSubmission issues for an empty draft', () => {
      const empty = createDraft('Europe/Lisbon');
      const issues = missingSubmissionIssues(empty, { now: NOW, boundAccounts: null });
      expect(issues.map((issue) => issue.key)).toEqual([
        'composer.validationMedia',
        'composer.validationPersona',
        'composer.validationTitle',
        'composer.validationDescription',
        'composer.validationSchedule',
      ]);
      const submission = buildSubmission(empty, { now: NOW, boundAccounts: null });
      expect(submission.ok).toBe(false);
      if (!submission.ok) expect(issues).toEqual(submission.issues);
    });

    it('includes the accounts issue when media is chosen but no account is', () => {
      const issues = missingSubmissionIssues(draft({ accounts: {} }), {
        now: NOW,
        boundAccounts: null,
      });
      expect(issues).toContainEqual({ field: 'accounts', key: 'composer.validationAccounts' });
    });

    it('shrinks as the draft is filled in', () => {
      const partial = draft({ title: '', description: '' });
      expect(
        missingSubmissionIssues(partial, { now: NOW, boundAccounts: null }).map((issue) => issue.field),
      ).toEqual(['title', 'description']);
    });
  });
});

describe('planFileSelection', () => {
  const image = (size = 1024): { type: string; name: string; size: number } => ({
    type: 'image/jpeg',
    name: 'photo.jpg',
    size,
  });
  const video = (size = 1024): { type: string; name: string; size: number } => ({
    type: 'video/mp4',
    name: 'clip.mp4',
    size,
  });

  it('returns empty for no files', () => {
    expect(planFileSelection([], 0)).toEqual({ kind: 'empty' });
  });

  it('rejects an unsupported content type', () => {
    expect(planFileSelection([{ type: 'image/gif', name: 'anim.gif', size: 10 }], 0)).toEqual({
      kind: 'unsupported',
    });
  });

  it('rejects a file over its size limit with the limit', () => {
    expect(planFileSelection([image(9 * 1024 * 1024)], 0)).toEqual({
      kind: 'tooLarge',
      limit: 8 * 1024 * 1024,
    });
    expect(planFileSelection([video(201 * 1024 * 1024)], 0)).toEqual({
      kind: 'tooLarge',
      limit: 200 * 1024 * 1024,
    });
  });

  it('rejects a batch mixing a video with other files', () => {
    expect(planFileSelection([image(), video()], 0)).toEqual({ kind: 'unsupported' });
    expect(planFileSelection([video(), video()], 0)).toEqual({ kind: 'unsupported' });
  });

  it('plans a single video', () => {
    expect(planFileSelection([video()], 0)).toEqual({
      kind: 'video',
      file: { contentType: 'video/mp4', kind: 'video' },
    });
  });

  it('plans images up to the carousel cap', () => {
    const plan = planFileSelection([image(), image(), image()], 0);
    expect(plan).toEqual({
      kind: 'images',
      accepted: [
        { contentType: 'image/jpeg', kind: 'image' },
        { contentType: 'image/jpeg', kind: 'image' },
        { contentType: 'image/jpeg', kind: 'image' },
      ],
      truncated: false,
    });
  });

  it('truncates images to the remaining carousel room', () => {
    const plan = planFileSelection([image(), image(), image()], 8);
    expect(plan.kind).toBe('images');
    if (plan.kind === 'images') {
      expect(plan.accepted).toHaveLength(2);
      expect(plan.truncated).toBe(true);
    }
  });

  it('reports full when the carousel already holds the cap', () => {
    expect(planFileSelection([image()], 10)).toEqual({ kind: 'full' });
  });
});
