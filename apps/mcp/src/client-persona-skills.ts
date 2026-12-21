import type { PostEngineerClient } from './client.js';
import { parseContractResponse } from './contract-response.js';
import type { BodyOf, ResponseOf } from './contracts/endpoint.js';
import {
  createPersonaSkill as createPersonaSkillContract,
  getPersonaSkill as getPersonaSkillContract,
  listPersonaSkills as listPersonaSkillsContract,
  updatePersonaSkill as updatePersonaSkillContract,
} from './contracts/persona-skills.js';
import { parsePersonaSkillMarkdown } from './contracts/persona-skills.js';

export async function listPersonaSkills(
  client: PostEngineerClient,
  personaId: string,
): Promise<ResponseOf<typeof listPersonaSkillsContract>> {
  const raw = await client.request(
    `/api/persona/skills?personaId=${encodeURIComponent(personaId)}`,
    { method: 'GET', headers: client.getHeaders() },
    'list persona skills',
  );
  return parseContractResponse(listPersonaSkillsContract, raw);
}

export async function getPersonaSkill(
  client: PostEngineerClient,
  personaId: string,
  slug: string,
): Promise<ResponseOf<typeof getPersonaSkillContract>> {
  const raw = await client.request(
    `/api/persona/skills/${encodeURIComponent(slug)}?personaId=${encodeURIComponent(personaId)}`,
    { method: 'GET', headers: client.getHeaders() },
    'get persona skill',
  );
  return parseContractResponse(getPersonaSkillContract, raw);
}

export async function createPersonaSkill(
  client: PostEngineerClient,
  body: BodyOf<typeof createPersonaSkillContract>,
): Promise<ResponseOf<typeof createPersonaSkillContract>> {
  const parsed = parsePersonaSkillMarkdown(body.markdown);
  if (!parsed.ok) throw new Error(parsed.error);
  const raw = await client.request(
    '/api/persona/skills',
    { method: 'POST', headers: client.getHeaders(), body: JSON.stringify(body) },
    'create persona skill',
  );
  return parseContractResponse(createPersonaSkillContract, raw);
}

export async function updatePersonaSkill(
  client: PostEngineerClient,
  body: { personaId: string; slug: string; markdown: string },
): Promise<ResponseOf<typeof updatePersonaSkillContract>> {
  const parsed = parsePersonaSkillMarkdown(body.markdown);
  if (!parsed.ok) throw new Error(parsed.error);
  const contractBody: BodyOf<typeof updatePersonaSkillContract> = {
    personaId: body.personaId,
    markdown: body.markdown,
  };
  const raw = await client.request(
    `/api/persona/skills/${encodeURIComponent(body.slug)}`,
    { method: 'PATCH', headers: client.getHeaders(), body: JSON.stringify(contractBody) },
    'update persona skill',
  );
  return parseContractResponse(updatePersonaSkillContract, raw);
}
