import { invalidAiLabelMessage, parseAiLabelFormValue } from '@/lib/ai-label-form';
import { PERSONA_NAME_MAX_LENGTH, PERSONA_NAME_MAX_LENGTH_MESSAGE } from '@/lib/contracts/persona-limits';
import { readPhotoUploadField } from '@/lib/persona-photo-field';
import { parseIdentityCardField, type IdentityCardField } from './identity-card-field';

export interface PersonaPatchBody {
  name: string | null;
  aiLabel: boolean | null;
  photoUploadId: string | null;
  identityCard: IdentityCardField;
}

type ParsePatchResult =
  | { ok: true; value: PersonaPatchBody }
  | { ok: false; error: string; field?: string; logMessage?: string };

export async function parsePatchBody(request: Request): Promise<ParsePatchResult> {
  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return { ok: false, error: 'Invalid multipart payload.' };
  }

  const rawName = formData.get('name');
  if (typeof rawName === 'string' && rawName.trim().length > PERSONA_NAME_MAX_LENGTH) {
    return { ok: false, error: PERSONA_NAME_MAX_LENGTH_MESSAGE, field: 'name' };
  }
  const name = typeof rawName === 'string' && rawName.trim().length > 0 ? rawName.trim() : null;

  const photo = readPhotoUploadField(formData);
  if (!photo.ok) return { ok: false, error: photo.error };

  const rawAiLabel = formData.get('aiLabel');
  const aiLabel = parseAiLabelFormValue(typeof rawAiLabel === 'string' ? rawAiLabel : null);
  if (!aiLabel.ok) {
    return { ok: false, error: invalidAiLabelMessage(rawAiLabel), logMessage: 'Invalid aiLabel. Use true or false.' };
  }

  const identityCard = parseIdentityCardField(formData.get('identityCard'));
  if (identityCard.status === 'invalid') {
    return { ok: false, error: identityCard.error };
  }

  return { ok: true, value: { name, aiLabel: aiLabel.value, photoUploadId: photo.uploadId, identityCard } };
}
