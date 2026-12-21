import { describe, it, expect } from 'vitest';
import { SOCIAL_PROVIDERS as socialProvidersFromTypes } from '@/lib/types';
import { SOCIAL_PROVIDERS as socialProvidersFromRegistry } from '@/lib/providers/registry';

describe('social providers — single source', () => {
  it('lib/types re-exports the registry list (same reference, no duplication)', () => {
    expect(socialProvidersFromTypes).toBe(socialProvidersFromRegistry);
  });

  it('covers youtube, instagram, bluesky, linkedin, threads, facebook, pinterest, 3speak, rumble, fanvue, telegram, tumblr, ghost, wordpress, blogger, mastodon, devto and hashnode', () => {
    expect([...socialProvidersFromTypes]).toEqual(['youtube', 'instagram', 'bluesky', 'linkedin', 'threads', 'facebook', 'pinterest', '3speak', 'rumble', 'fanvue', 'telegram', 'tumblr', 'ghost', 'wordpress', 'blogger', 'mastodon', 'devto', 'hashnode']);
  });
});
