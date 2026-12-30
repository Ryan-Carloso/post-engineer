import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/youtube', () => ({ getYouTubeVideoInfo: vi.fn() }));
vi.mock('../youtube-retention', () => ({ youtubeRetention: vi.fn() }));
vi.mock('@/lib/upload/handlers', () => ({ getAuthenticatedClient: vi.fn() }));
vi.mock('@/lib/linkedin', () => ({ getLinkedInSocialActions: vi.fn() }));
vi.mock('@/lib/threads', () => ({ getThreadsInsights: vi.fn() }));
vi.mock('@/lib/facebook', () => ({ getFacebookVideoInsights: vi.fn() }));
vi.mock('@/lib/social-accounts', () => ({ getSocialAccountTokens: vi.fn() }));
vi.mock('@/lib/upload/fresh-token', () => ({ getFreshSocialAccountTokens: vi.fn() }));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn(() => ({})) }));
vi.mock('@/lib/instagram', () => ({
  InstagramService: class {
    getMediaInsights = vi.fn();
  },
}));

import {
  DAILY_METRICS_COUNTER_PROVIDERS,
  PROVIDER_DAILY_METRICS,
  PROVIDER_POST_VIEWS,
  SOCIAL_PROVIDERS,
} from '@/lib/contracts/providers';
import { COUNTER_FETCHERS, NO_COUNTERS_FETCHER } from '../provider-counters';

const DAILY_METRICS_KINDS = ['counters', 'no-counters'];

describe('provider daily metrics coverage', () => {
  it('declares daily-metrics coverage for every provider in the canonical registry', () => {
    expect(Object.keys(PROVIDER_DAILY_METRICS).sort()).toEqual([...SOCIAL_PROVIDERS].sort());
    for (const provider of SOCIAL_PROVIDERS) {
      expect(DAILY_METRICS_KINDS).toContain(PROVIDER_DAILY_METRICS[provider]);
    }
  });

  it('derives the counter provider list from the declaration in registry order', () => {
    const declared = SOCIAL_PROVIDERS.filter(
      (provider) => PROVIDER_DAILY_METRICS[provider] === 'counters',
    );
    expect(DAILY_METRICS_COUNTER_PROVIDERS).toEqual(declared);
    expect(DAILY_METRICS_COUNTER_PROVIDERS).toEqual([
      'youtube', 'instagram', 'bluesky', 'linkedin', 'threads', 'facebook', 'pinterest', '3speak', 'tumblr',
      'blogger', 'mastodon', 'devto',
    ]);
  });

  it('registers a counter fetcher for every registry provider', () => {
    expect(Object.keys(COUNTER_FETCHERS).sort()).toEqual([...SOCIAL_PROVIDERS].sort());
  });

  it('matches the declaration to the fetcher reality for every provider', () => {
    for (const provider of SOCIAL_PROVIDERS) {
      if (PROVIDER_DAILY_METRICS[provider] === 'counters') {
        expect(COUNTER_FETCHERS[provider]).not.toBe(NO_COUNTERS_FETCHER);
      } else {
        expect(COUNTER_FETCHERS[provider]).toBe(NO_COUNTERS_FETCHER);
      }
    }
  });

  it('never promises views from a provider whose counters are not collected', () => {
    for (const provider of SOCIAL_PROVIDERS) {
      if (PROVIDER_POST_VIEWS[provider] === 'reported') expect(PROVIDER_DAILY_METRICS[provider]).toBe('counters');
    }
  });

  it('reads no counters at all from a provider declared as having none', async () => {
    const target = { provider: 'wordpress', accountId: 'wp', externalId: 'post-1' } as never;
    await expect(NO_COUNTERS_FETCHER('user-1', target, { window: '3d', now: new Date() })).resolves.toEqual({
      views: null, likes: null, comments: null, saves: null,
    });
  });
});
