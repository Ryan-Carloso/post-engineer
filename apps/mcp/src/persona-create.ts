import { z } from 'zod';

import { createPersonaAccountsField } from './account-shapes.js';
import { PersonaAvatarFields } from './persona-avatar.js';
import { IdentityCardField } from './persona-card-actions.js';

export const CreatePersonaShape = {
  name: z.string().min(1, 'Name is required').describe('Name of the persona'),
  ...PersonaAvatarFields,
  aiLabel: z.boolean().optional().describe('Mark this persona\'s videos as AI-generated when publishing (YouTube, Instagram, Threads, Facebook, Pinterest).'),
  identityCard: IdentityCardField.nullable().optional().describe('create: null or leaving it out stores no card. update: null removes the card, and leaving it out keeps it.'),
  accounts: createPersonaAccountsField,
};

export const CreatePersonaSchema = z.object(CreatePersonaShape);
