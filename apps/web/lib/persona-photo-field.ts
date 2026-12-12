const PERSONA_PHOTO_UPLOAD_FIELD = 'photoUploadId';

export const PERSONA_PHOTO_FORM_RETIRED_MESSAGE =
  'Persona photos are no longer sent in the form. Get a link with POST /api/persona/photo-upload-url, PUT the image to its signedUrl, ' +
  'confirm it with POST /api/videos/uploads/{uploadId}/complete, then send photoUploadId.';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type PhotoUploadField = { ok: true; uploadId: string | null } | { ok: false; error: string };

export function readPhotoUploadField(formData: FormData): PhotoUploadField {
  if (formData.get('photo') !== null) return { ok: false, error: PERSONA_PHOTO_FORM_RETIRED_MESSAGE };
  const raw = formData.get(PERSONA_PHOTO_UPLOAD_FIELD);
  if (raw === null || (typeof raw === 'string' && raw.trim() === '')) return { ok: true, uploadId: null };
  if (typeof raw !== 'string' || !UUID_PATTERN.test(raw.trim())) {
    return { ok: false, error: 'photoUploadId must be the uploadId of a completed persona photo upload.' };
  }
  return { ok: true, uploadId: raw.trim() };
}
