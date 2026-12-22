import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { PostEngineerClient } from './client.js';
import { parseContractResponse } from './contract-response.js';
import type { ResponseOf } from './contracts/endpoint.js';
import {
  getPersonaPersonality as getPersonaPersonalityContract,
  listPersonaPersonalityVersions as listPersonaPersonalityVersionsContract,
  proposePersonaPersonalityChange as proposePersonaPersonalityChangeContract,
  setPersonaPersonality as setPersonaPersonalityContract,
  PersonaPersonalityAuthorSchema,
} from './contracts/persona-personality.js';
import { parsePersonaPersonalityMarkdown } from './contracts/persona-personality-markdown.js';

const GetPersonaPersonalitySchema = z.object({
  success: z.literal(true),
  personalityMarkdown: z.string(),
  personalityUpdatedAt: z.string().nullable(),
  version: z.number().int().positive().nullable(),
});
export type PersonaPersonality = z.infer<typeof GetPersonaPersonalitySchema>;

const SetPersonaPersonalitySchema = GetPersonaPersonalitySchema.extend({
  version: z.number().int().positive(),
});
export type SavedPersonaPersonality = z.infer<typeof SetPersonaPersonalitySchema>;

const PersonaPersonalityVersionSchema = z.object({
  version: z.number().int().positive(),
  author: PersonaPersonalityAuthorSchema,
  reason: z.string().nullable(),
  evidencePostIds: z.array(z.string()).nullable(),
  restoredFrom: z.number().int().positive().nullable(),
  createdAt: z.string(),
  markdown: z.string(),
});

const ListPersonaPersonalityVersionsSchema = z.object({
  success: z.literal(true),
  versions: z.array(PersonaPersonalityVersionSchema),
  nextBefore: z.number().int().positive().nullable(),
});
export type PersonaPersonalityVersions = z.infer<typeof ListPersonaPersonalityVersionsSchema>;

export async function getPersonaPersonality(
  client: PostEngineerClient,
  personaId: string,
): Promise<PersonaPersonality> {
  const raw = await client.request(
    `/api/persona/personality?personaId=${encodeURIComponent(personaId)}`,
    { method: 'GET', headers: client.getHeaders() },
    'get persona personality',
  );
  const parsed = parseContractResponse(getPersonaPersonalityContract, raw);
  return GetPersonaPersonalitySchema.parse({
    success: true,
    personalityMarkdown: parsed.personalityMarkdown,
    personalityUpdatedAt: parsed.personalityUpdatedAt,
    version: parsed.version,
  });
}

export async function setPersonaPersonality(
  client: PostEngineerClient,
  personaId: string,
  markdown: string,
  reason?: string,
  expectedVersion?: number | null,
): Promise<SavedPersonaPersonality> {
  const parsedMarkdown = parsePersonaPersonalityMarkdown(markdown);
  if (!parsedMarkdown.ok) throw new Error(parsedMarkdown.error);
  if (parsedMarkdown.value === null && reason !== undefined) throw new Error('a cleared personality takes no reason');
  const raw = await client.request(
    '/api/persona/personality',
    {
      method: 'PUT',
      headers: client.getHeaders(),
      body: JSON.stringify({
        personaId,
        markdown,
        writeId: randomUUID(),
        ...(reason === undefined ? {} : { reason }),
        ...(expectedVersion === undefined ? {} : { expectedVersion }),
      }),
    },
    'set persona personality',
  );
  const saved = parseContractResponse(setPersonaPersonalityContract, raw);
  return SetPersonaPersonalitySchema.parse({
    success: true,
    personalityMarkdown: saved.personalityMarkdown,
    personalityUpdatedAt: saved.personalityUpdatedAt,
    version: saved.version,
  });
}

export async function listPersonaPersonalityVersions(
  client: PostEngineerClient,
  query: { personaId: string; limit?: number; before?: number },
): Promise<PersonaPersonalityVersions> {
  const params = new URLSearchParams({ personaId: query.personaId });
  if (query.limit !== undefined) params.set('limit', String(query.limit));
  if (query.before !== undefined) params.set('before', String(query.before));
  const raw = await client.request(
    `/api/persona/personality/versions?${params.toString()}`,
    { method: 'GET', headers: client.getHeaders() },
    'list persona personality versions',
  );
  return parseContractResponse(listPersonaPersonalityVersionsContract, raw);
}

export async function proposePersonaPersonalityChange(
  client: PostEngineerClient,
  body: { personaId: string; experimentId: string; markdown: string },
): Promise<ResponseOf<typeof proposePersonaPersonalityChangeContract>> {
  const parsed = parsePersonaPersonalityMarkdown(body.markdown);
  if (!parsed.ok) throw new Error(parsed.error);
  if (parsed.value === null) throw new Error('a proposal cannot clear the whole personality');
  const raw = await client.request(
    '/api/persona/personality/proposals',
    { method: 'POST', headers: client.getHeaders(), body: JSON.stringify(body) },
    'propose persona personality change',
  );
  return parseContractResponse(proposePersonaPersonalityChangeContract, raw);
}
