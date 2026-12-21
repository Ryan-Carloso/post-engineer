import { z } from 'zod';
import type { PostEngineerClient } from './client.js';
import { parseContractResponse } from './contract-response.js';
import type { ResponseOf } from './contracts/endpoint.js';
import {
  getPersonaBible as getPersonaBibleContract,
  listPersonaBibleVersions as listPersonaBibleVersionsContract,
  proposePersonaBibleChange as proposePersonaBibleChangeContract,
  setPersonaBible as setPersonaBibleContract,
  PersonaBibleAuthorSchema,
  type PersonaBibleChanges,
} from './contracts/persona-bible.js';
import {
  parsePersonaPersonalityMarkdown,
  renderPersonaPersonalityMarkdown,
} from './contracts/persona-personality-markdown.js';

const GetPersonaPersonalitySchema = z.object({
  success: z.literal(true),
  personalityMarkdown: z.string(),
  personalityUpdatedAt: z.string().nullable(),
});
export type PersonaPersonality = z.infer<typeof GetPersonaPersonalitySchema>;

const SetPersonaPersonalitySchema = GetPersonaPersonalitySchema.extend({
  version: z.number().int().positive().nullable(),
});
export type SavedPersonaPersonality = z.infer<typeof SetPersonaPersonalitySchema>;

const PersonaPersonalityVersionSchema = z.object({
  version: z.number().int().positive(),
  author: PersonaBibleAuthorSchema,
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
    `/api/persona/bible?personaId=${encodeURIComponent(personaId)}`,
    { method: 'GET', headers: client.getHeaders() },
    'get persona personality',
  );
  const parsed = parseContractResponse(getPersonaBibleContract, raw);
  return GetPersonaPersonalitySchema.parse({
    success: true,
    personalityMarkdown: renderPersonaPersonalityMarkdown(parsed.bible),
    personalityUpdatedAt: parsed.bibleUpdatedAt,
  });
}

export async function setPersonaPersonality(
  client: PostEngineerClient,
  personaId: string,
  markdown: string,
  reason?: string,
): Promise<SavedPersonaPersonality> {
  const parsedMarkdown = parsePersonaPersonalityMarkdown(markdown);
  if (!parsedMarkdown.ok) throw new Error(parsedMarkdown.error);
  const bible = parsedMarkdown.value;
  if (bible === null && reason !== undefined) throw new Error('a cleared personality takes no reason');
  const raw = await client.request(
    '/api/persona/bible',
    { method: 'PUT', headers: client.getHeaders(), body: JSON.stringify(reason === undefined ? { personaId, bible } : { personaId, bible, reason }) },
    'set persona personality',
  );
  const saved = parseContractResponse(setPersonaBibleContract, raw);
  return SetPersonaPersonalitySchema.parse({
    success: true,
    personalityMarkdown: renderPersonaPersonalityMarkdown(saved.bible),
    personalityUpdatedAt: saved.bibleUpdatedAt,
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
    `/api/persona/bible/versions?${params.toString()}`,
    { method: 'GET', headers: client.getHeaders() },
    'list persona personality versions',
  );
  const parsed = parseContractResponse(listPersonaBibleVersionsContract, raw);
  return ListPersonaPersonalityVersionsSchema.parse({
    success: true,
    versions: parsed.versions.map((version) => ({
      version: version.version,
      author: version.author,
      reason: version.reason,
      evidencePostIds: version.evidencePostIds,
      restoredFrom: version.restoredFrom,
      createdAt: version.createdAt,
      markdown: renderPersonaPersonalityMarkdown(version.bible),
    })),
    nextBefore: parsed.nextBefore,
  });
}

export async function proposePersonaPersonalityChange(
  client: PostEngineerClient,
  body: { personaId: string; experimentId: string; changes: PersonaBibleChanges },
): Promise<ResponseOf<typeof proposePersonaBibleChangeContract>> {
  const raw = await client.request(
    '/api/persona/bible/proposals',
    { method: 'POST', headers: client.getHeaders(), body: JSON.stringify(body) },
    'propose persona personality change',
  );
  return parseContractResponse(proposePersonaBibleChangeContract, raw);
}
