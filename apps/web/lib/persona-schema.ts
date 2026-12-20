import { z } from 'zod';
import {
  parsePublishingAccountsField,
  type PersonaDefaultAccounts,
} from './persona-publishing-accounts';
import { AI_LABEL_FORM_VALUES, invalidAiLabelMessage, invalidRealPersonMessage } from './ai-label-form';
import type { IdentityCard } from './contracts/persona-identity-card';
import { parseIdentityCardField } from '@/app/api/persona/identity-card-field';
import { readPhotoUploadField } from './persona-photo-field';
import {
  PIPELINE_TEMPLATE_SLUGS,
  legacyPipelineTemplate,
  type PipelineTemplateSlug,
} from './contracts/persona-pipeline-templates';

const optionalText = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), schema.optional());

export const personaFormSchema = z.object({
  name: optionalText(z.string().trim().min(1)),
  aiLabel: optionalText(z.enum(AI_LABEL_FORM_VALUES)),
});

const RealPersonFieldSchema = z.enum(AI_LABEL_FORM_VALUES);

const FIELD_ERRORS: Record<string, (value: unknown) => string> = {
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
    isRealPerson: boolean;
    identityCard: IdentityCard | null;
    publishingAccounts: PersonaDefaultAccounts;
    pipelineTemplate: PipelineTemplateSlug;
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

  const rawRealPerson = formData.get('isRealPerson');
  const isRealPerson = RealPersonFieldSchema.safeParse(rawRealPerson);
  if (!isRealPerson.success) {
    const error = rawRealPerson === null ? 'isRealPerson is required: true or false.' : invalidRealPersonMessage(rawRealPerson);
    return { ok: false, error, field: 'isRealPerson' };
  }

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

  const pipelineTemplateField = formData.get('pipelineTemplate');
  const pipelineTemplateValue =
    typeof pipelineTemplateField === 'string' && pipelineTemplateField.trim() !== ''
      ? pipelineTemplateField.trim()
      : undefined;
  if (
    pipelineTemplateValue !== undefined &&
    !(PIPELINE_TEMPLATE_SLUGS as readonly string[]).includes(pipelineTemplateValue)
  ) {
    return {
      ok: false,
      error: `pipelineTemplate must be one of: ${PIPELINE_TEMPLATE_SLUGS.join(', ')}.`,
      field: 'pipelineTemplate',
    };
  }
  const pipelineTemplate = legacyPipelineTemplate(pipelineTemplateValue);

  return {
    ok: true,
    value: {
      values: {
        name: values.name,
        aiLabel: values.aiLabel === undefined ? null : values.aiLabel === 'true',
        isRealPerson: isRealPerson.data === 'true',
        identityCard: identityCard.status === 'set' ? identityCard.card : null,
        publishingAccounts: binding.accounts,
        pipelineTemplate,
      },
      photoUploadId: photo.uploadId,
    },
  };
}
