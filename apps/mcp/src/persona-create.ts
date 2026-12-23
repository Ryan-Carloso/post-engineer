import { z } from 'zod';

import { createPersonaAccountsField } from './account-shapes.js';
import { PersonaAvatarFields } from './persona-avatar.js';
import { IdentityCardField } from './persona-card-actions.js';

export const CreatePersonaShape = {
  name: z.string().min(1, 'Name is required').describe('Name of the persona'),
  ...PersonaAvatarFields,
  aiLabel: z.boolean().optional().describe('Label this persona\'s videos AI-generated when publishing.'),
  identityCard: IdentityCardField.nullable().optional().describe('create: null/omitted = no card. update: null removes, omitted keeps.'),
  accounts: createPersonaAccountsField,
};

export const CreatePersonaSchema = z.object(CreatePersonaShape);
