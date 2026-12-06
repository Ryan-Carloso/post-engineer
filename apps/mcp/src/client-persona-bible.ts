import type { PostEngineerClient } from './client.js';
import { parseContractResponse } from './contract-response.js';
import type { ResponseOf } from './contracts/endpoint.js';
import {
  getPersonaBible as getPersonaBibleContract,
  setPersonaBible as setPersonaBibleContract,
  type PersonaBible,
} from './contracts/persona-bible.js';

export async function getPersonaBible(
  client: PostEngineerClient,
  personaId: string,
): Promise<ResponseOf<typeof getPersonaBibleContract>> {
  const raw = await client.request(
    `/api/persona/bible?personaId=${encodeURIComponent(personaId)}`,
    { method: 'GET', headers: client.getHeaders() },
    'get persona bible',
  );
  return parseContractResponse(getPersonaBibleContract, raw);
}

export async function setPersonaBible(
  client: PostEngineerClient,
  personaId: string,
  bible: PersonaBible | null,
): Promise<ResponseOf<typeof setPersonaBibleContract>> {
  const raw = await client.request(
    '/api/persona/bible',
    { method: 'PUT', headers: client.getHeaders(), body: JSON.stringify({ personaId, bible }) },
    'set persona bible',
  );
  return parseContractResponse(setPersonaBibleContract, raw);
}
