import { z } from 'zod';
import {
  parsePublishingAccountsField,
  type PersonaDefaultAccounts,
} from './persona-publishing-accounts';
import { AI_LABEL_FORM_VALUES, invalidAiLabelMessage } from './ai-label-form';
import { PERSONA_NAME_MAX_LENGTH, PERSONA_NAME_MAX_LENGTH_MESSAGE } from './contracts/persona-limits';
import type { IdentityCard } from './contracts/persona-identity-card';
import { parseIdentityCardField } from '@/app/api/persona/identity-card-field';
import { readPhotoUploadField } from './persona-photo-field';

const optionalText = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), schema.optional());

export const personaFormSchema = z.object({
  name: optionalText(z.string().trim().min(1).max(PERSONA_NAME_MAX_LENGTH, PERSONA_NAME_MAX_LENGTH_MESSAGE)),
  aiLabel: optionalText(z.enum(AI_LABEL_FORM_VALUES)),
});

const FIELD_ERRORS: Record<string, (value: unknown) => string> = {
  name: () => PERSONA_NAME_MAX_LENGTH_MESSAGE,
  aiLabel: (value) => invalidAiLabelMessage(value),
};

function fieldError(error: z.ZodError, entries: Record<string, unknown>): { error: string; field: string } {
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? '');
    const builder = FIELD_ERRORS[key];
    if (builder) return { error: builder(entries[key]), field: key };
  }
  return { error: 'Invalid persona form payload.', field: 'body' };
}

export type PersonaFormMode = 'create' | 'debug';

export type ParsedPersonaForm = {
  values: {
    name: string;
    aiLabel: boolean | null;
    identityCard: IdentityCard | null;
    publishingAccounts: PersonaDefaultAccounts;
  };
  photoUploadId: string | null;
};

export type ParsePersonaFormResult =
  | { ok: true; value: ParsedPersonaForm }
  | { ok: false; error: string; field: string };

export function parsePersonaForm(formData: FormData, mode?: PersonaFormMode): ParsePersonaFormResult {
  void mode;
  const entries = Object.fromEntries(
    Array.from(formData.entries()).filter(([, value]) => typeof value === 'string'),
  );
  const parsed = personaFormSchema.safeParse(entries);
  if (!parsed.success) {
    return { ok: false, ...fieldError(parsed.error, entries) };
  }
  const values = parsed.data;

  const photo = readPhotoUploadField(formData);
  if (!photo.ok) {
    return { ok: false, error: photo.error, field: 'photoUploadId' };
  }

  if (!values.name) {
    return { ok: false, error: 'Persona name is required.', field: 'name' };
  }
  const binding = parsePublishingAccountsField(formData.get('publishingAccounts'));
  if (!binding.ok) {
    return { ok: false, error: binding.error, field: 'publishingAccounts' };
  }

  const identityCard = parseIdentityCardField(formData.get('identityCard'));
  if (identityCard.status === 'invalid') {
    return { ok: false, error: identityCard.error, field: 'identityCard' };
  }

  return {
    ok: true,
    value: {
      values: {
        name: values.name,
        aiLabel: values.aiLabel === undefined ? null : values.aiLabel === 'true',
        identityCard: identityCard.status === 'set' ? identityCard.card : null,
        publishingAccounts: binding.accounts,
      },
      photoUploadId: photo.uploadId,
    },
  };
}
