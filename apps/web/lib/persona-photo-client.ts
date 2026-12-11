import { notifyIfSessionExpired } from '@/lib/session-expiry';

export class PersonaPhotoUploadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PersonaPhotoUploadError';
  }
}

async function serverError(response: Response, fallback: string): Promise<PersonaPhotoUploadError> {
  notifyIfSessionExpired(response);
  try {
    const payload = (await response.json()) as { error?: unknown };
    if (typeof payload.error === 'string' && payload.error.length > 0) return new PersonaPhotoUploadError(payload.error);
  } catch {
    return new PersonaPhotoUploadError(fallback);
  }
  return new PersonaPhotoUploadError(fallback);
}

async function uploadPersonaPhoto(photo: File): Promise<string> {
  const minted = await fetch('/api/persona/photo-upload-url', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ contentType: photo.type, sizeBytes: photo.size }),
  });
  if (!minted.ok) throw await serverError(minted, 'Could not start the photo upload.');
  const { uploadId, signedUrl } = (await minted.json()) as { uploadId: string; signedUrl: string };
  const put = await fetch(signedUrl, { method: 'PUT', headers: { 'content-type': photo.type }, body: photo });
  if (!put.ok) throw new PersonaPhotoUploadError('The photo upload failed. Try again.');
  const completed = await fetch(`/api/videos/uploads/${encodeURIComponent(uploadId)}/complete`, { method: 'POST' });
  if (!completed.ok) throw await serverError(completed, 'Could not confirm the photo upload.');
  return uploadId;
}

export async function withUploadedPhoto(formData: FormData): Promise<FormData> {
  const photo = formData.get('photo');
  if (!(photo instanceof File)) return formData;
  const uploadId = await uploadPersonaPhoto(photo);
  const next = new FormData();
  for (const [key, value] of formData.entries()) {
    if (key !== 'photo') next.append(key, value);
  }
  next.append('photoUploadId', uploadId);
  return next;
}
