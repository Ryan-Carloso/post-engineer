import { describe, expect, it } from 'vitest';
import { providerOrder } from '@/lib/publisher/provider-round';

describe('providerOrder', () => {
  it('keeps the slot order untouched when nothing has to be protected', () => {
    expect(providerOrder(['3speak', 'instagram', 'youtube'], false)).toEqual(['3speak', 'instagram', 'youtube']);
  });

  it('runs the resumable long uploads last so a park does not eat the budget of a quick network', () => {
    expect(providerOrder(['youtube', 'instagram', '3speak', 'bluesky', 'linkedin'], true)).toEqual([
      'instagram',
      'bluesky',
      'youtube',
      '3speak',
      'linkedin',
    ]);
  });
});
