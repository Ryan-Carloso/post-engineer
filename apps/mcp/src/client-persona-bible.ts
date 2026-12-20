import type { PostEngineerClient } from './client.js';
import { parseContractResponse } from './contract-response.js';
import type { ResponseOf } from './contracts/endpoint.js';
import {
  getPersonaBible as getPersonaBibleContract,
  listPersonaBibleVersions as listPersonaBibleVersionsContract,
  proposePersonaBibleChange as proposePersonaBibleChangeContract,
  setPersonaBible as setPersonaBibleContract,
  type PersonaBible,
  type PersonaBibleChanges,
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
  reason?: string,
): Promise<ResponseOf<typeof setPersonaBibleContract>> {
  const raw = await client.request(
    '/api/persona/bible',
    { method: 'PUT', headers: client.getHeaders(), body: JSON.stringify(reason === undefined ? { personaId, bible } : { personaId, bible, reason }) },
    'set persona bible',
  );
  return parseContractResponse(setPersonaBibleContract, raw);
}

export async function listPersonaBibleVersions(
  client: PostEngineerClient,
  query: { personaId: string; limit?: number; before?: number },
): Promise<ResponseOf<typeof listPersonaBibleVersionsContract>> {
  const params = new URLSearchParams({ personaId: query.personaId });
  if (query.limit !== undefined) params.set('limit', String(query.limit));
  if (query.before !== undefined) params.set('before', String(query.before));
  const raw = await client.request(
    `/api/persona/bible/versions?${params.toString()}`,
    { method: 'GET', headers: client.getHeaders() },
    'list persona bible versions',
  );
  return parseContractResponse(listPersonaBibleVersionsContract, raw);
}

export async function proposePersonaBibleChange(
  client: PostEngineerClient,
  body: { personaId: string; experimentId: string; changes: PersonaBibleChanges },
): Promise<ResponseOf<typeof proposePersonaBibleChangeContract>> {
  const raw = await client.request(
    '/api/persona/bible/proposals',
    { method: 'POST', headers: client.getHeaders(), body: JSON.stringify(body) },
    'propose persona bible change',
  );
  return parseContractResponse(proposePersonaBibleChangeContract, raw);
}
