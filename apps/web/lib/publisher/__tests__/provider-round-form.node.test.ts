import { describe, expect, it } from 'vitest';
import { buildForm } from '@/lib/publisher/provider-round-form';
import type { ProviderPlan } from '@/lib/publisher/plan';
import type { SlotMedia } from '@/lib/publisher/publish-accounts';
import type { SocialProvider } from '@/lib/contracts/providers';

function plan(provider: SocialProvider): ProviderPlan {
  return { provider, fields: [], accountIds: ['account-1'] };
}

function image(name: string): SlotMedia {
  return { name, bytes: new Uint8Array([1, 2, 3]), contentType: 'image/jpeg' };
}

const items: SlotMedia[] = ['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg', 'e.jpg', 'f.jpg'].map(image);

describe('buildForm carousel media', () => {
  it('appends every image for a multi-image provider under its media field', () => {
    const form = buildForm(plan('bluesky'), items[0]!, null, null, items);
    expect(form.getAll('video')).toHaveLength(4);
  });

  it('truncates to the provider cap in order', () => {
    const form = buildForm(plan('mastodon'), items[0]!, null, null, items);
    const files = form.getAll('file');
    expect(files).toHaveLength(4);
    expect((files[3] as File).name).toBe('d.jpg');
  });

  it('sends only the first image to a single-image provider', () => {
    const form = buildForm(plan('pinterest'), items[0]!, null, null, items);
    expect(form.getAll('video')).toHaveLength(1);
  });

  it('sends only the first image when there are no extra items', () => {
    const form = buildForm(plan('bluesky'), items[0]!, null, null, [items[0]!]);
    expect(form.getAll('video')).toHaveLength(1);
  });

  it('never appends extra media for a video', () => {
    const video: SlotMedia = { name: 'v.mp4', bytes: new Uint8Array([1]), contentType: 'video/mp4' };
    const form = buildForm(plan('bluesky'), video, null, null, [video, image('x.jpg')]);
    expect(form.getAll('video')).toHaveLength(1);
  });

  it('sends carousel stored paths for Meta providers', () => {
    const stored = items.map((item, index) => ({
      ...item,
      bytes: null,
      storageRef: { bucket: 'videos' as const, path: `user-1/photo-${index}.jpg` },
    }));
    const form = buildForm(plan('instagram'), stored[0]!, null, null, stored);
    expect(form.get('storedMediaPath')).toBe('user-1/photo-0.jpg');
    expect(form.getAll('storedMediaPaths')).toEqual(['user-1/photo-1.jpg', 'user-1/photo-2.jpg', 'user-1/photo-3.jpg', 'user-1/photo-4.jpg', 'user-1/photo-5.jpg']);
  });
});
