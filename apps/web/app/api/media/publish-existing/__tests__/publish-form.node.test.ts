import { describe, it, expect } from 'vitest';

import { buildExistingMediaForm } from '../publish-form';

const BASE_FIELDS = {
  title: 'Porto walk',
  description: 'Walking the riverside at sunset.',
  caption: 'Walking the riverside at sunset.',
  tags: ['porto'],
  privacyStatus: 'public',
  boardId: '123456',
  accountIds: ['acc-1', 'acc-2'],
  aiLabel: true,
  firstComment: null,
};

function formEntries(form: FormData): Array<[string, string]> {
  const entries: Array<[string, string]> = [];
  for (const [key, value] of form.entries()) {
    entries.push([key, value instanceof File ? `FILE:${value.name}:${value.type}` : value]);
  }
  return entries;
}

describe('buildExistingMediaForm', () => {
  it('builds the youtube form (video + title + description + tags + privacy)', () => {
    const form = buildExistingMediaForm('youtube', BASE_FIELDS, Buffer.from([1, 2]), 'video/mp4');
    const entries = formEntries(form);
    expect(entries).toContainEqual(['provider', 'youtube']);
    expect(entries).toContainEqual(['video', 'FILE:video.mp4:video/mp4']);
    expect(entries).toContainEqual(['title', 'Porto walk']);
    expect(entries).toContainEqual(['description', 'Walking the riverside at sunset.']);
    expect(entries).toContainEqual(['tags', 'porto']);
    expect(entries).toContainEqual(['privacyStatus', 'public']);
    expect(entries).toContainEqual(['aiLabel', 'true']);
    expect(entries).toContainEqual(['accountIds', 'acc-1']);
    expect(entries).toContainEqual(['accountIds', 'acc-2']);
  });

  it('builds the instagram form (file + caption + ig ids) for a video', () => {
    const form = buildExistingMediaForm('instagram', BASE_FIELDS, Buffer.from([1, 2]), 'video/mp4');
    const entries = formEntries(form);
    expect(entries).toContainEqual(['provider', 'instagram']);
    expect(entries).toContainEqual(['file', 'FILE:video.mp4:video/mp4']);
    expect(entries).toContainEqual(['caption', 'Walking the riverside at sunset.']);
    expect(entries).toContainEqual(['aiLabel', 'true']);
    expect(entries).toContainEqual(['igAccountIds', 'acc-1']);
    expect(entries).not.toContainEqual(['video', 'FILE:video.mp4:video/mp4']);
  });

  it('builds the instagram form for an image with an image filename', () => {
    const form = buildExistingMediaForm('instagram', BASE_FIELDS, Buffer.from([0xff, 0xd8]), 'image/jpeg');
    const entries = formEntries(form);
    expect(entries).toContainEqual(['file', 'FILE:image.jpg:image/jpeg']);
    expect(entries).toContainEqual(['caption', 'Walking the riverside at sunset.']);
  });

  it('uses a text filename for text content', () => {
    const form = buildExistingMediaForm('bluesky', BASE_FIELDS, Buffer.from([1, 2]), 'text/plain');
    expect(formEntries(form)).toContainEqual(['video', 'FILE:post.txt:text/plain']);
  });

  it('uses a .mov filename for quicktime video', () => {
    const form = buildExistingMediaForm('youtube', BASE_FIELDS, Buffer.from([1, 2]), 'video/quicktime');
    expect(formEntries(form)).toContainEqual(['video', 'FILE:video.mov:video/quicktime']);
  });

  it('builds the pinterest form (video + title + description + board)', () => {
    const form = buildExistingMediaForm('pinterest', BASE_FIELDS, Buffer.from([1, 2]), 'video/mp4');
    const entries = formEntries(form);
    expect(entries).toContainEqual(['provider', 'pinterest']);
    expect(entries).toContainEqual(['boardId', '123456']);
    expect(entries).toContainEqual(['title', 'Porto walk']);
    expect(entries).toContainEqual(['pinterestAccountIds', 'acc-1']);
    expect(entries).toContainEqual(['aiLabel', 'true']);
  });

  it('builds the threads form (video + caption + ai label)', () => {
    const form = buildExistingMediaForm('threads', BASE_FIELDS, Buffer.from([1, 2]), 'video/mp4');
    const entries = formEntries(form);
    expect(entries).toContainEqual(['provider', 'threads']);
    expect(entries).toContainEqual(['caption', 'Walking the riverside at sunset.']);
    expect(entries).toContainEqual(['aiLabel', 'true']);
    expect(entries).toContainEqual(['threadsAccountIds', 'acc-1']);
  });

  it('builds the facebook form (video + caption + ai label)', () => {
    const form = buildExistingMediaForm('facebook', BASE_FIELDS, Buffer.from([1, 2]), 'video/mp4');
    const entries = formEntries(form);
    expect(entries).toContainEqual(['provider', 'facebook']);
    expect(entries).toContainEqual(['caption', 'Walking the riverside at sunset.']);
    expect(entries).toContainEqual(['aiLabel', 'true']);
    expect(entries).toContainEqual(['facebookAccountIds', 'acc-1']);
  });

  it('builds the bluesky form (video + caption + did)', () => {
    const form = buildExistingMediaForm('bluesky', BASE_FIELDS, Buffer.from([1, 2]), 'video/mp4');
    const entries = formEntries(form);
    expect(entries).toContainEqual(['did', 'acc-1']);
    expect(entries).toContainEqual(['caption', 'Walking the riverside at sunset.']);
    expect(entries).not.toContainEqual(['aiLabel', 'true']);
  });

  it('builds the rumble form (video + title + description)', () => {
    const form = buildExistingMediaForm('rumble', BASE_FIELDS, Buffer.from([1, 2]), 'video/mp4');
    const entries = formEntries(form);
    expect(entries).toContainEqual(['title', 'Porto walk']);
    expect(entries).toContainEqual(['description', 'Walking the riverside at sunset.']);
    expect(entries).toContainEqual(['rumbleAccountIds', 'acc-1']);
  });

  it('builds the Ghost form with an image, title, description and Ghost account ids only', () => {
    const form = buildExistingMediaForm(
      'ghost',
      { ...BASE_FIELDS, title: '  Porto walk  ', description: '  Walking the riverside.  ', firstComment: 'Link' },
      Buffer.from([0xff, 0xd8, 0xff]),
      'image/jpeg',
    );
    const entries = formEntries(form);
    expect(entries).toContainEqual(['provider', 'ghost']);
    expect(entries).toContainEqual(['video', 'FILE:image.jpg:image/jpeg']);
    expect(entries).toContainEqual(['title', 'Porto walk']);
    expect(entries).toContainEqual(['description', 'Walking the riverside.']);
    expect(entries).toContainEqual(['ghostAccountIds', 'acc-1']);
    expect(entries).toContainEqual(['ghostAccountIds', 'acc-2']);
    expect(form.has('caption')).toBe(false);
    expect(form.has('tags')).toBe(false);
    expect(form.has('aiLabel')).toBe(false);
    expect(form.has('firstComment')).toBe(false);
    expect(form.has('boardId')).toBe(false);
  });

  it.each(['youtube', 'instagram', 'bluesky', 'linkedin', 'threads', 'telegram'] as const)(
    'sends the first comment to %s',
    (provider) => {
      const form = buildExistingMediaForm(provider, { ...BASE_FIELDS, firstComment: 'Link in bio' }, Buffer.from([1, 2]), 'video/mp4');
      expect(formEntries(form)).toContainEqual(['firstComment', 'Link in bio']);
    },
  );

  it.each(['pinterest', '3speak', 'rumble', 'fanvue', 'facebook', 'ghost'] as const)('leaves the first comment out for %s', (provider) => {
    const form = buildExistingMediaForm(provider, { ...BASE_FIELDS, firstComment: 'Link in bio' }, Buffer.from([1, 2]), 'video/mp4');
    expect(form.has('firstComment')).toBe(false);
  });

  it('sends no first comment field when there is none', () => {
    const form = buildExistingMediaForm('youtube', BASE_FIELDS, Buffer.from([1, 2]), 'video/mp4');
    expect(form.has('firstComment')).toBe(false);
  });

  it.each(['instagram', 'threads', 'facebook'] as const)('sends %s by stored reference without a file', (provider) => {
    const form = buildExistingMediaForm(provider, BASE_FIELDS, Buffer.from([1, 2]), 'video/mp4', null, {
      bucket: 'videos',
      path: 'user-1/direct-uploads/up-1.mp4',
    });
    expect(form.get('storedMediaPath')).toBe('user-1/direct-uploads/up-1.mp4');
    expect(form.get('storedMediaBucket')).toBe('videos');
    expect(form.get('storedMediaKind')).toBe('video');
    expect(form.get('file')).toBeNull();
    expect(form.get('video')).toBeNull();
  });

  it('ignores the stored reference for a byte provider', () => {
    const form = buildExistingMediaForm('youtube', BASE_FIELDS, Buffer.from([1, 2]), 'video/mp4', null, {
      bucket: 'videos',
      path: 'user-1/direct-uploads/up-1.mp4',
    });
    expect(form.get('video')).toBeInstanceOf(File);
    expect(form.get('storedMediaPath')).toBeNull();
  });

  it('sends mastodon held media as the file field its handler reads', () => {
    const form = buildExistingMediaForm('mastodon', BASE_FIELDS, Buffer.from([1, 2]), 'image/png', null, {
      bucket: 'uploads',
      path: 'user-1/direct-uploads/up-1.png',
    });
    expect(form.get('file')).toBeInstanceOf(File);
    expect(form.get('storedMediaPath')).toBeNull();
    expect(form.get('storedMediaKind')).toBeNull();
  });

  it.each([
    ['instagram', 'file'],
    ['mastodon', 'file'],
    ['devto', 'image'],
    ['bluesky', 'video'],
  ] as const)('appends the %s media file exactly once, as %s', (provider, field) => {
    const form = buildExistingMediaForm(provider, BASE_FIELDS, Buffer.from([1, 2]), 'image/png');
    const mediaEntries = formEntries(form).filter(([key]) => ['file', 'image', 'video'].includes(key));
    expect(mediaEntries).toEqual([[field, 'FILE:image.png:image/png']]);
  });
});

describe('buildExistingMediaForm thumbnail', () => {
  const THUMBNAIL = { buffer: Buffer.from([0xff, 0xd8, 0xff]), contentType: 'image/jpeg' as const };

  it('adds the thumbnail file to the youtube form', () => {
    const form = buildExistingMediaForm('youtube', BASE_FIELDS, Buffer.from([1, 2]), 'video/mp4', THUMBNAIL);
    expect(formEntries(form)).toContainEqual(['thumbnail', 'FILE:thumbnail.jpg:image/jpeg']);
  });

  it('names a PNG thumbnail with a png extension', () => {
    const form = buildExistingMediaForm('youtube', BASE_FIELDS, Buffer.from([1, 2]), 'video/mp4', { buffer: Buffer.from([0x89]), contentType: 'image/png' });
    expect(formEntries(form)).toContainEqual(['thumbnail', 'FILE:thumbnail.png:image/png']);
  });

  it('sends no thumbnail field when there is none', () => {
    const form = buildExistingMediaForm('youtube', BASE_FIELDS, Buffer.from([1, 2]), 'video/mp4');
    expect(form.has('thumbnail')).toBe(false);
  });

  it.each(['instagram', 'bluesky', 'rumble', 'pinterest'] as const)('keeps the thumbnail out of the %s form', (provider) => {
    const form = buildExistingMediaForm(provider, BASE_FIELDS, Buffer.from([1, 2]), 'video/mp4', THUMBNAIL);
    expect(form.has('thumbnail')).toBe(false);
  });
});


describe('buildExistingMediaForm text-only Blogger', () => {
  it('builds a text-only Blogger form with title, description and account ids and no file', () => {
    const form = buildExistingMediaForm('blogger', { ...BASE_FIELDS, title: '  Porto walk  ' }, null, 'text/plain');
    expect(form.get('provider')).toBe('blogger');
    expect(form.get('title')).toBe('Porto walk');
    expect(form.get('description')).toBe('Walking the riverside at sunset.');
    expect(form.getAll('bloggerAccountIds')).toEqual(['acc-1', 'acc-2']);
    expect(form.get('video')).toBeNull();
    expect(form.get('file')).toBeNull();
    expect(form.has('caption')).toBe(false);
    expect(form.has('firstComment')).toBe(false);
    expect(form.has('aiLabel')).toBe(false);
  });

  it('never appends bytes for a text-only provider even when media is passed', () => {
    const form = buildExistingMediaForm('blogger', BASE_FIELDS, Buffer.from([1, 2]), 'video/mp4');
    expect(form.get('video')).toBeNull();
    expect(form.get('file')).toBeNull();
    expect(form.get('title')).toBe('Porto walk');
  });
});
