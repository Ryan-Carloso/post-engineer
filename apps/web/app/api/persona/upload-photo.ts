import { personaAssetPath } from '@/lib/persona-photo';
import { putMedia } from '@/lib/storage/media-store';
import { logger } from '@/lib/logger';

export async function uploadFile(
  userId: string,
  personaId: string,
  file: File,
  extension: string,
): Promise<string | null> {
  const path = personaAssetPath(userId, personaId, `photo.${extension}`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    await putMedia('personas', path, bytes, file.type);
  } catch (error) {
    logger.error('[api/persona] storage upload failed', error, { path });
    return null;
  }
  return path;
}
