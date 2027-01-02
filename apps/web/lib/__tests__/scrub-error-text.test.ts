import { describe, expect, it } from 'vitest';
import { errorMessageOf, scrubErrorText, scrubSecretValues, scrubTextLeaves } from '@/lib/scrub-error-text';

describe('scrubSecretValues', () => {
  it('redacts key=value secrets and bearer tokens', () => {
    expect(scrubSecretValues('failed password=hunter2 for user')).toBe('failed password=[redacted] for user');
    expect(scrubSecretValues('token: abc123, retry')).toBe('token=[redacted], retry');
    expect(scrubSecretValues('Authorization Bearer abc.def.ghi rejected')).toBe('Authorization Bearer [redacted] rejected');
  });

  it('redacts sk- keys and URL userinfo', () => {
    const fakeSk = `sk-${'a'.repeat(24)}`;
    expect(scrubSecretValues(`key ${fakeSk} leaked`)).toBe('key [redacted] leaked');
    expect(scrubSecretValues('GET https://user:pw@host.example/a')).toBe('GET https://[redacted]@host.example/a');
  });

  it('leaves text without secrets untouched', () => {
    expect(scrubSecretValues('Media ID not found')).toBe('Media ID not found');
  });
});

describe('scrubErrorText', () => {
  it('returns an empty string for empty input', () => {
    expect(scrubErrorText('')).toBe('');
  });

  it('replaces absolute paths with <path>/name', () => {
    expect(scrubErrorText('cannot open /srv/data/cache/clip.mp4 now')).toBe('cannot open <path>/clip.mp4 now');
  });

  it('replaces a supplied root with its placeholder and keeps only the file name', () => {
    const text = 'ENOENT /home/tester/projects/app/video.mp4 missing';
    expect(scrubErrorText(text, 500, [['/home/tester', '<home>']])).toBe('ENOENT <home>/video.mp4 missing');
  });

  it('keeps URLs readable', () => {
    expect(scrubErrorText('HTTP 502 from https://api.example.com/v1/upload')).toBe(
      'HTTP 502 from https://api.example.com/v1/upload',
    );
  });

  it('scrubs secrets before truncating, keeping the first line and the tail', () => {
    const text = `first line failed\n${'x'.repeat(300)}\nlast detail token=SECRETVALUE`;
    const scrubbed = scrubErrorText(text, 100);
    expect(scrubbed.startsWith('first line failed\n…\n')).toBe(true);
    expect(scrubbed.endsWith('token=[redacted]')).toBe(true);
    expect(scrubbed).not.toContain('SECRETVALUE');
    expect(scrubbed.length).toBeLessThanOrEqual(100);
  });

  it('keeps the head and the tail when a single line exceeds the budget', () => {
    const text = `FACEBOOK_INSIGHTS_FAILED: (#10) ${'x'.repeat(300)} reference-PAGES_ACCESS for details.`;
    const scrubbed = scrubErrorText(text, 200);
    expect(scrubbed.startsWith('FACEBOOK_INSIGHTS_FAILED: (#10)')).toBe(true);
    expect(scrubbed.endsWith('reference-PAGES_ACCESS for details.')).toBe(true);
    expect(scrubbed.length).toBeLessThanOrEqual(200);
  });

  it('returns short text unchanged', () => {
    expect(scrubErrorText('Instagram token expired')).toBe('Instagram token expired');
  });
});

describe('scrubTextLeaves', () => {
  it('scrubs string leaves inside nested objects and arrays', () => {
    expect(
      scrubTextLeaves(
        {
          provider: 'youtube',
          details: { message: 'cannot open /srv/data/cache/clip.mp4 now' },
          tags: ['ok', '/srv/x/y.mp4'],
        },
        500,
      ),
    ).toEqual({
      provider: 'youtube',
      details: { message: 'cannot open <path>/clip.mp4 now' },
      tags: ['ok', '<path>/y.mp4'],
    });
  });

  it('leaves numbers, booleans and null untouched', () => {
    expect(scrubTextLeaves({ count: 3, ok: true, missing: null }, 500)).toEqual({
      count: 3,
      ok: true,
      missing: null,
    });
  });

  it('caps long string leaves', () => {
    const capped = scrubTextLeaves('x'.repeat(600), 500);
    expect(typeof capped).toBe('string');
    expect(String(capped).length).toBeLessThanOrEqual(500);
  });
});

describe('errorMessageOf', () => {
  it('reads the message from errors and strings', () => {
    expect(errorMessageOf(new TypeError('fetch failed'))).toBe('fetch failed');
    expect(errorMessageOf('plain')).toBe('plain');
    expect(errorMessageOf(42)).toBe('');
  });
});
