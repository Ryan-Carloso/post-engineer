import { vi } from 'vitest';

export const PHOTO_UPLOAD_ID = '22222222-2222-4222-8222-222222222222';

type Deps = { putPhoto: (path: string, bytes: Uint8Array, contentType: string) => Promise<void> };

export async function personaPhotoUploadMock() {
  const actual = await vi.importActual<typeof import('@/lib/persona-photo-upload')>('@/lib/persona-photo-upload');
  return {
    ...actual,
    takePersonaPhotoUpload: vi.fn(async (deps: Deps, userId: string, personaId: string, uploadId: string) => {
      const photoPath = `${userId}/${personaId}/photo.png`;
      await deps.putPhoto(photoPath, new Uint8Array([0x89, 0x50, 0x4e, 0x47]), 'image/png');
      return { photoPath, sourcePath: `${userId}/persona-photos/${uploadId}.png` };
    }),
  };
}
