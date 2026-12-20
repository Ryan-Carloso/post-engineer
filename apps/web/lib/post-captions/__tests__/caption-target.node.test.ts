import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findRepoRoot } from '@/test/repo-root';
import { youtubeVideoId } from '@/lib/metrics/post-metrics';
import { isYouTubeVideoId } from '@/lib/youtube-captions';
import { CAPTION_VIDEO_URL_PATTERN, captionTarget, isCaptionVideoUrl } from '../caption-target';

const root = findRepoRoot(import.meta.url);
const migration = readFileSync(join(root, 'supabase', 'migrations', '148_post-captions.sql'), 'utf8');
const check = readFileSync(join(root, 'scripts', 'db', 'check-post-captions.sql'), 'utf8');

function sqlUrlCases(): Array<{ url: string; accepted: boolean }> {
  const start = check.indexOf('insert into caption_video_urls (url, accepted) values');
  if (start < 0) throw new Error('check-post-captions.sql has no caption_video_urls list');
  const block = check.slice(start, check.indexOf(';\n', start));
  return Array.from(block.matchAll(/^ {2}\('((?:[^']|'')*)', (true|false)\)/gm), (match) => ({
    url: match[1].split("''").join("'"),
    accepted: match[2] === 'true',
  }));
}

function outcome(videoUrl: string): Record<string, string> {
  return { provider: 'youtube', status: 'published', accountId: 'UC-b', videoUrl };
}

describe('caption video URL', () => {
  const cases = sqlUrlCases();

  it('is the very pattern the database uses to list due captions', () => {
    expect(migration).toContain(`(o.outcome->>'videoUrl') ~ '${CAPTION_VIDEO_URL_PATTERN}'`);
  });

  it('is checked against the same URL list in SQL, with both answers', () => {
    expect(cases.filter((entry) => entry.accepted).length).toBeGreaterThanOrEqual(8);
    expect(cases.filter((entry) => !entry.accepted).length).toBeGreaterThanOrEqual(15);
  });

  it('accepts in code exactly the URLs the SQL check accepts', () => {
    for (const { url, accepted } of cases) {
      expect({ url, accepted: captionTarget([outcome(url)]) !== null }).toEqual({ url, accepted });
    }
  });

  it('accepts only URLs the shared YouTube link parser reads as a video id', () => {
    for (const { url, accepted } of cases.filter((entry) => entry.accepted)) {
      const id = youtubeVideoId(url);
      expect({ url, id: id !== null && isYouTubeVideoId(id) }).toEqual({ url, id: accepted });
    }
  });

  it('rejects text around a valid link', () => {
    expect(isCaptionVideoUrl('https://youtu.be/abcdefghijk')).toBe(true);
    expect(isCaptionVideoUrl('see https://youtu.be/abcdefghijk')).toBe(false);
    expect(isCaptionVideoUrl('https://youtu.be/abcdefghijk\n')).toBe(false);
  });
});

describe('captionTarget', () => {
  it('takes the first YouTube outcome that did not fail and has an account, as the database does', () => {
    expect(captionTarget([
      { provider: 'instagram', status: 'published', accountId: 'ig', postId: 'm' },
      { ...outcome('https://youtu.be/abcdefghijk'), status: 'failed' },
      { ...outcome('https://youtu.be/bcdefghijkl'), accountId: '' },
      { ...outcome('https://youtu.be/cdefghijklm'), accountId: 7 },
      outcome('https://youtu.be/defghijklmn'),
      outcome('https://youtu.be/efghijklmno'),
    ])).toEqual({ provider: 'youtube', accountId: 'UC-b', externalId: 'defghijklmn' });
  });

  it('skips outcomes that are not records or carry no readable URL', () => {
    expect(captionTarget([null, 'youtube', { provider: 'youtube', status: 'published', accountId: 'UC-b', videoUrl: 7 }])).toBeNull();
    expect(captionTarget([outcome('https://youtube.com/watch?v=abcdefghijkl'), outcome('https://youtu.be/abcdefghijk')]))
      .toEqual({ provider: 'youtube', accountId: 'UC-b', externalId: 'abcdefghijk' });
  });

  it('reads the id of every accepted URL shape', () => {
    expect(captionTarget([outcome('https://www.youtube.com/watch?v=abcdefghijk&t=1')])?.externalId).toBe('abcdefghijk');
    expect(captionTarget([outcome('https://youtube.com/shorts/abcdefghijk?feature=share')])?.externalId).toBe('abcdefghijk');
    expect(captionTarget([outcome('https://youtu.be/abcdefghijk?si=x')])?.externalId).toBe('abcdefghijk');
  });
});
