import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const credit = vi.hoisted(() => vi.fn((): string | null => 'Published with Post Engineer'));
vi.mock('@/lib/beta-limits', () => ({ betaPostCredit: credit }));

import { SOCIAL_PROVIDERS, type SocialProvider } from '@/lib/contracts/providers';
import { MAX_IMAGE_UPLOAD_BYTES, MAX_VIDEO_UPLOAD_BYTES } from '@/lib/contracts/videos';
import { creditPublishForm, withPostCredit, type PostCreditLimits } from '../post-credit';

const LINE = '\n\nPublished with Post Engineer';
const ACCOUNT = 'acct-1';
const LIMITS: PostCreditLimits = {
  accountLimits: {},
  mastodonLimits: { [ACCOUNT]: { maxCharacters: 500, charactersReservedPerUrl: 23 } },
};

function credited(provider: SocialProvider, text: string, limits = LIMITS, accounts = [ACCOUNT]): string {
  return withPostCredit(provider, text, accounts, limits);
}

describe('withPostCredit', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    credit.mockReturnValue('Published with Post Engineer');
  });

  it.each(SOCIAL_PROVIDERS)('ends a %s post with the line as its own paragraph', (provider) => {
    expect(credited(provider, 'My copy')).toBe(`My copy${LINE}`);
  });

  it.each([
    ['youtube', 5000],
    ['instagram', 2200],
    ['bluesky', 300],
    ['linkedin', 3000],
    ['threads', 500],
    ['facebook', 63206],
    ['pinterest', 800],
    ['fanvue', 800],
    ['telegram', 1024],
    ['tumblr', 4096],
    ['mastodon', 500],
    ['hashnode', 100_000],
  ] as const)('fills %s up to its %i limit and leaves the text alone one character later', (provider, max) => {
    const room = max - LINE.length;
    expect(credited(provider, 'a'.repeat(room))).toBe('a'.repeat(room) + LINE);
    expect(credited(provider, 'a'.repeat(room + 1))).toBe('a'.repeat(room + 1));
  });

  it('counts bytes on YouTube and Threads', () => {
    const text = 'é'.repeat(240);
    expect(credited('threads', text)).toBe(text);
    expect(credited('instagram', text)).toBe(text + LINE);
    expect(credited('youtube', 'é'.repeat(2490))).toBe('é'.repeat(2490));
  });

  it('respects the strictest account of the form', () => {
    const limits: PostCreditLimits = {
      accountLimits: {
        'linkedin:short': { maxTextChars: 20, maxImageBytes: MAX_IMAGE_UPLOAD_BYTES, maxVideoBytes: MAX_VIDEO_UPLOAD_BYTES },
      },
      mastodonLimits: {
        big: { maxCharacters: 500, charactersReservedPerUrl: 23 },
        small: { maxCharacters: 20, charactersReservedPerUrl: 23 },
      },
    };
    expect(credited('linkedin', 'My copy', limits, [ACCOUNT, 'short'])).toBe('My copy');
    expect(credited('linkedin', 'My copy', limits, [ACCOUNT])).toBe(`My copy${LINE}`);
    expect(credited('mastodon', 'My copy', limits, ['big', 'small'])).toBe('My copy');
    expect(credited('mastodon', 'My copy', limits, ['unknown'])).toBe('My copy');
  });

  it('never repeats the line', () => {
    const once = credited('youtube', 'My copy');
    expect(credited('youtube', once)).toBe(once);
    expect(credited('youtube', `${once}\n`)).toBe(`${once}\n`);
  });

  it('adds nothing to a blank text, on a self-hosted server or after the beta', () => {
    expect(credited('youtube', '  ')).toBe('  ');
    vi.stubEnv('SELF_HOSTED', 'true');
    expect(credited('youtube', 'My copy')).toBe('My copy');
    vi.unstubAllEnvs();
    credit.mockReturnValue(null);
    expect(credited('youtube', 'My copy')).toBe('My copy');
  });
});

describe('creditPublishForm', () => {
  it('credits only the text the network reads, and leaves the first comment alone', () => {
    const form = new FormData();
    form.append('title', 'Title');
    form.append('description', 'Board copy');
    form.append('caption', 'Caption');
    form.append('firstComment', 'Hi');
    creditPublishForm(form, 'pinterest', [ACCOUNT], LIMITS);
    expect(Object.fromEntries(form)).toEqual({
      title: 'Title',
      description: `Board copy${LINE}`,
      caption: 'Caption',
      firstComment: 'Hi',
    });
  });

  it('falls back to the caption when the description is blank', () => {
    const form = new FormData();
    form.append('description', ' ');
    form.append('caption', 'Caption');
    creditPublishForm(form, 'pinterest', [ACCOUNT], LIMITS);
    expect(form.get('description')).toBe(' ');
    expect(form.get('caption')).toBe(`Caption${LINE}`);
  });

  it('leaves a form without text as it is', () => {
    const form = new FormData();
    creditPublishForm(form, 'instagram', [ACCOUNT], LIMITS);
    expect([...form.keys()]).toEqual([]);
  });
});
