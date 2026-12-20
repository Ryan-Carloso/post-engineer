import { z } from 'zod';

import { createPersonaAccountsField } from './account-shapes.js';
import { PersonaAvatarFields } from './persona-avatar.js';
import { IdentityCardField } from './persona-card-actions.js';
import { PipelineTemplateSlugSchema } from './contracts/persona-pipeline-templates.js';

export const CreatePersonaShape = {
  name: z.string().min(1, 'Name is required').describe('Name of the persona'),
  ...PersonaAvatarFields,
  aiLabel: z.boolean().optional().describe('Label this persona\'s videos AI-generated when publishing.'),
  isRealPerson: z.boolean().describe('A real person: tests and bible changes wait for the owner.'),
  identityCard: IdentityCardField.nullable().optional().describe('create: null/omitted = no card. update: null removes, omitted keeps.'),
  pipelineTemplate: PipelineTemplateSlugSchema.optional().describe('Pipeline template: default. Omitted: default.'),
  accounts: createPersonaAccountsField,
};

export const CreatePersonaSchema = z.object(CreatePersonaShape);
