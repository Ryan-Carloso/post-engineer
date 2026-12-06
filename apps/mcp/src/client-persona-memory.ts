import type { PostEngineerClient } from './client.js';
import { parseContractResponse } from './contract-response.js';
import type { BodyOf, ResponseOf } from './contracts/endpoint.js';
import {
  addPersonaMemory as addPersonaMemoryContract,
  deletePersonaMemory as deletePersonaMemoryContract,
  getPersonaContext as getPersonaContextContract,
  listPersonaMemories as listPersonaMemoriesContract,
  updatePersonaMemory as updatePersonaMemoryContract,
  type PersonaMemoryKind,
} from './contracts/persona-memory.js';

export async function getPersonaContext(
  client: PostEngineerClient,
  personaId: string,
): Promise<ResponseOf<typeof getPersonaContextContract>> {
  const raw = await client.request(
    `/api/persona/context?personaId=${encodeURIComponent(personaId)}`,
    { method: 'GET', headers: client.getHeaders() },
    'get persona context',
  );
  return parseContractResponse(getPersonaContextContract, raw);
}

export async function listPersonaMemories(
  client: PostEngineerClient,
  personaId: string,
  filters: { kind?: PersonaMemoryKind; limit?: number },
): Promise<ResponseOf<typeof listPersonaMemoriesContract>> {
  const params = new URLSearchParams({ personaId });
  if (filters.kind !== undefined) params.set('kind', filters.kind);
  if (filters.limit !== undefined) params.set('limit', String(filters.limit));
  const raw = await client.request(
    `/api/persona/memory?${params.toString()}`,
    { method: 'GET', headers: client.getHeaders() },
    'list persona memories',
  );
  return parseContractResponse(listPersonaMemoriesContract, raw);
}

export async function addPersonaMemory(
  client: PostEngineerClient,
  body: BodyOf<typeof addPersonaMemoryContract>,
): Promise<ResponseOf<typeof addPersonaMemoryContract>> {
  const raw = await client.request(
    '/api/persona/memory',
    { method: 'POST', headers: client.getHeaders(), body: JSON.stringify(body) },
    'add persona memory',
  );
  return parseContractResponse(addPersonaMemoryContract, raw);
}

export async function updatePersonaMemory(
  client: PostEngineerClient,
  id: string,
  changes: BodyOf<typeof updatePersonaMemoryContract>,
): Promise<ResponseOf<typeof updatePersonaMemoryContract>> {
  const raw = await client.request(
    `/api/persona/memory/${encodeURIComponent(id)}`,
    { method: 'PATCH', headers: client.getHeaders(), body: JSON.stringify(changes) },
    'update persona memory',
  );
  return parseContractResponse(updatePersonaMemoryContract, raw);
}

export async function deletePersonaMemory(
  client: PostEngineerClient,
  id: string,
): Promise<ResponseOf<typeof deletePersonaMemoryContract>> {
  const raw = await client.request(
    `/api/persona/memory/${encodeURIComponent(id)}`,
    { method: 'DELETE', headers: client.getHeaders() },
    'delete persona memory',
  );
  return parseContractResponse(deletePersonaMemoryContract, raw);
}
