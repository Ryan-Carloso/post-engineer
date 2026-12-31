import { z } from 'zod';

import { createPersonaAccountsField } from './account-shapes.js';
import { PERSONA_NAME_MAX_LENGTH, PERSONA_NAME_MAX_LENGTH_MESSAGE } from './contracts/persona-limits.js';
import { PersonaAvatarFields } from './persona-avatar.js';
import { IdentityCardField } from './persona-card-actions.js';

export const CreatePersonaShape = {
  name: z
    .string()
    .min(1, 'Name is required')
    .max(PERSONA_NAME_MAX_LENGTH, PERSONA_NAME_MAX_LENGTH_MESSAGE)
    .describe('Name of the persona'),
  ...PersonaAvatarFields,
  aiLabel: z.boolean().optional().describe('Label this persona\'s videos AI-generated when publishing.'),
  identityCard: IdentityCardField.nullable().optional().describe('create: null/omitted = no card. update: null removes, omitted keeps.'),
  accounts: createPersonaAccountsField,
};

export const CreatePersonaSchema = z.object(CreatePersonaShape);
