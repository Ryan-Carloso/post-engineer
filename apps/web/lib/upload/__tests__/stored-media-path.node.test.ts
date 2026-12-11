import { describe, expect, it } from 'vitest';

import { ownerScopedStoredRef, storedPathBelongs } from '@/lib/upload/stored-media-path';

const USER_ID = 'user-1';

describe('storedPathBelongs', () => {
  it('accepts only the prefix the handler enforces for each bucket', () => {
    expect(storedPathBelongs('videos', `${USER_ID}/direct-uploads/up.mp4`, USER_ID)).toBe(true);
    expect(storedPathBelongs('videos', 'legacy/up.mp4', USER_ID)).toBe(false);
    expect(storedPathBelongs('videos', `other/up.mp4`, USER_ID)).toBe(false);
    expect(storedPathBelongs('uploads', `scheduled-media/${USER_ID}/photo.png`, USER_ID)).toBe(true);
    expect(storedPathBelongs('uploads', 'scheduled-media/other/photo.png', USER_ID)).toBe(false);
    expect(storedPathBelongs('uploads', `${USER_ID}/photo.png`, USER_ID)).toBe(false);
  });

  it('rejects empty, absolute and dot segments', () => {
    expect(storedPathBelongs('videos', '', USER_ID)).toBe(false);
    expect(storedPathBelongs('videos', `/${USER_ID}/up.mp4`, USER_ID)).toBe(false);
    expect(storedPathBelongs('videos', `${USER_ID}//up.mp4`, USER_ID)).toBe(false);
    expect(storedPathBelongs('videos', `${USER_ID}/./up.mp4`, USER_ID)).toBe(false);
    expect(storedPathBelongs('videos', `${USER_ID}/../up.mp4`, USER_ID)).toBe(false);
    expect(storedPathBelongs('videos', `${USER_ID}/up.mp4/`, USER_ID)).toBe(false);
  });
});

describe('ownerScopedStoredRef', () => {
  it('returns the reference only when the handler would accept it', () => {
    expect(ownerScopedStoredRef('videos', `${USER_ID}/up.mp4`, USER_ID)).toEqual({
      bucket: 'videos',
      path: `${USER_ID}/up.mp4`,
    });
    expect(ownerScopedStoredRef('uploads', `scheduled-media/${USER_ID}/a.png`, USER_ID)).toEqual({
      bucket: 'uploads',
      path: `scheduled-media/${USER_ID}/a.png`,
    });
  });

  it('returns undefined for every path the handler refuses', () => {
    expect(ownerScopedStoredRef('videos', 'legacy/up.mp4', USER_ID)).toBeUndefined();
    expect(ownerScopedStoredRef('videos', `${USER_ID}/../up.mp4`, USER_ID)).toBeUndefined();
    expect(ownerScopedStoredRef('uploads', `${USER_ID}/a.png`, USER_ID)).toBeUndefined();
  });
});
