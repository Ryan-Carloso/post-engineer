import type { CreatePersonaInput, UpdatePersonaInput } from './client-types.js';

export function appendCreatePersonaFields(formData: FormData, input: CreatePersonaInput): void {
  formData.set('name', input.name);
  formData.set('aiLabel', String(input.aiLabel ?? false));
  formData.set('isRealPerson', String(input.isRealPerson));
  if (input.identityCard !== undefined) formData.set('identityCard', JSON.stringify(input.identityCard));
  if (input.pipelineTemplate !== undefined) formData.set('pipelineTemplate', input.pipelineTemplate);
}

export function appendUpdatePersonaFields(formData: FormData, input: UpdatePersonaInput): void {
  if (input.aiLabel !== undefined) formData.set('aiLabel', String(input.aiLabel));
  if (input.isRealPerson !== undefined) formData.set('isRealPerson', String(input.isRealPerson));
  if (input.identityCard !== undefined) formData.set('identityCard', JSON.stringify(input.identityCard));
}
