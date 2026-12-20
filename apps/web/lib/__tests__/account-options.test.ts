import { describe, expect, it } from 'vitest';
import type { PublicAccountItem } from '@/lib/providers/registry';
import { accountOption, formatSocialHandle } from '../account-options';

const INSTAGRAM_BASE: Extract<PublicAccountItem, { provider: 'instagram' }> = {
  provider: 'instagram',
  igUserId: 'ig1',
  username: 'vivalave',
  recordId: 'rec-ig1',
  connectedAt: 1,
  lastUsed: 1,
};

describe('formatSocialHandle', () => {
  it('prefixes a single @ when the handle has none', () => {
    expect(formatSocialHandle('vivalave')).toBe('@vivalave');
  });

  it('does not double the @ when the handle already includes it', () => {
    expect(formatSocialHandle('@vivalave')).toBe('@vivalave');
    expect(formatSocialHandle('@@vivalave')).toBe('@vivalave');
  });
});

describe('accountOption instagram label', () => {
  it('uses one @ for instagram usernames stored with or without a prefix', () => {
    expect(accountOption({ ...INSTAGRAM_BASE, username: '@vivalave' }).label).toBe('@vivalave');
    expect(accountOption(INSTAGRAM_BASE).label).toBe('@vivalave');
  });
});

describe('accountOption tumblr label', () => {
  const TUMBLR_BASE: Extract<PublicAccountItem, { provider: 'tumblr' }> = {
    provider: 'tumblr',
    recordId: 'rec-tumblr-1',
    providerAccountId: 'blog-uuid-1',
    accountName: 'Alpha Blog',
    blogIdentifier: 'blog-uuid-1',
    blogName: 'Alpha',
    blogTitle: 'Alpha Blog',
    connectedAt: 1,
    lastUsed: 1,
  };

  it('uses the verified blog name normalized as a hostname label', () => {
    expect(accountOption(TUMBLR_BASE)).toEqual({ id: 'blog-uuid-1', provider: 'tumblr', label: 'alpha' });
    expect(accountOption({ ...TUMBLR_BASE, blogName: ' https://Alpha.tumblr.com ' }).label).toBe('alpha');
  });

  it('refuses an account whose blog name is missing or not a valid hostname label', () => {
    for (const blogName of ['', 'not a hostname', 'alpha.example']) {
      expect(() => accountOption({ ...TUMBLR_BASE, blogName })).toThrow('missing a valid blog name');
    }
  });
});
