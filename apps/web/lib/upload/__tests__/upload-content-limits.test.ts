import { describe, expect, it } from 'vitest';

import { MAX_VIDEO_UPLOAD_BYTES } from '@/lib/contracts/upload-types';
import { YOUTUBE_THUMBNAIL_MAX_BYTES } from '@/lib/contracts/thumbnail';
import { MULTIPART_OVERHEAD_BYTES } from '@/lib/upload/bounded-form-data';
import { hasOversizeMedia, UPLOAD_CONTENT_MAX_BODY_BYTES } from '@/lib/upload/upload-content-limits';

function formWith(field: string, bytes: number): FormData {
  const form = new FormData();
  form.append(field, new File([new Uint8Array(bytes)], 'clip.mp4', { type: 'video/mp4' }));
  return form;
}

describe('UPLOAD_CONTENT_MAX_BODY_BYTES', () => {
  it('is the 200 MB video limit plus a thumbnail and the multipart overhead', () => {
    expect(MAX_VIDEO_UPLOAD_BYTES).toBe(200 * 1024 * 1024);
    expect(UPLOAD_CONTENT_MAX_BODY_BYTES).toBe(
      MAX_VIDEO_UPLOAD_BYTES + YOUTUBE_THUMBNAIL_MAX_BYTES + MULTIPART_OVERHEAD_BYTES,
    );
  });
});

describe('hasOversizeMedia', () => {
  it.each(['video', 'file'])('flags a %s part over the limit', (field) => {
    expect(hasOversizeMedia(formWith(field, 11), 10)).toBe(true);
    expect(hasOversizeMedia(formWith(field, 10), 10)).toBe(false);
  });

  it('ignores text fields and an empty form', () => {
    const form = new FormData();
    form.append('video', 'not-a-file');
    expect(hasOversizeMedia(form, 1)).toBe(false);
    expect(hasOversizeMedia(new FormData(), 1)).toBe(false);
  });
});
