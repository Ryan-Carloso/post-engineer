import type { NextResponse } from 'next/server';

import { apiErrorResponse } from '@/lib/api-error';
import { logger } from '@/lib/logger';
import { runAfterResponse } from '@/lib/after-response';
import { defaultPersonaPhotoPut, takePersonaPhotoUpload, type PersonaPhotoDeps } from '@/lib/persona-photo-upload';
import { VideoUploadError, createSupabaseVideoUploadStore } from '@/lib/videos/signed-upload';
import { createVideoUploadStorage } from '@/lib/videos/upload-storage';

export type TakenPhoto = { ok: true; photoPath: string } | { ok: false; response: NextResponse };

function defaultDeps(): PersonaPhotoDeps {
  return { store: createSupabaseVideoUploadStore(), storage: createVideoUploadStorage(), putPhoto: defaultPersonaPhotoPut };
}

export async function takeUploadedPhoto(
  route: string,
  userId: string,
  personaId: string,
  uploadId: string,
  deps: PersonaPhotoDeps = defaultDeps(),
): Promise<TakenPhoto> {
  try {
    const taken = await takePersonaPhotoUpload(deps, userId, personaId, uploadId, new Date());
    await runAfterResponse('persona photo upload cleanup', async () => {
      const { error } = await deps.storage.remove([taken.sourcePath]);
      if (error) logger.warn('[api/persona] photo upload cleanup failed', { upload_id: uploadId });
    });
    return { ok: true, photoPath: taken.photoPath };
  } catch (error) {
    if (error instanceof VideoUploadError) {
      return { ok: false, response: apiErrorResponse(error.status, error.message, { route, code: error.code, field: 'photoUploadId' }) };
    }
    logger.error('[api/persona] photo upload failed', error, { upload_id: uploadId });
    return { ok: false, response: apiErrorResponse(500, 'Failed to upload photo.', { route }) };
  }
}
