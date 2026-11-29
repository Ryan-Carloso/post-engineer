import type { z } from 'zod';
import type { PostEngineerClient } from './client.js';
import { parseContractResponse } from './contract-response.js';
import type { ResponseOf } from './contracts/endpoint.js';
import {
  claimVideoScript as claimContract,
  createVideoScript as createContract,
  getVideoScript as getContract,
  listVideoScripts as listContract,
  releaseVideoScript as releaseContract,
  reviewVideoScript as reviewContract,
  type CreateVideoScriptBodySchema,
  type ReviewVideoScriptBodySchema,
  type VideoScriptStatus,
} from './contracts/video-scripts.js';

export async function createVideoScript(
  client: PostEngineerClient,
  body: z.input<typeof CreateVideoScriptBodySchema>,
): Promise<ResponseOf<typeof createContract>> {
  const raw = await client.request('/api/scripts', { method: 'POST', headers: client.getHeaders(), body: JSON.stringify(body) }, 'create script');
  return parseContractResponse(createContract, raw);
}

export async function listVideoScripts(
  client: PostEngineerClient,
  filter: { status?: VideoScriptStatus; personaId?: string },
): Promise<ResponseOf<typeof listContract>> {
  const params = new URLSearchParams();
  if (filter.status !== undefined) params.set('status', filter.status);
  if (filter.personaId !== undefined) params.set('personaId', filter.personaId);
  const query = params.size === 0 ? '' : `?${params.toString()}`;
  const raw = await client.request(`/api/scripts${query}`, { method: 'GET', headers: client.getHeaders() }, 'list scripts');
  return parseContractResponse(listContract, raw);
}

export async function getVideoScript(client: PostEngineerClient, id: string): Promise<ResponseOf<typeof getContract>> {
  const raw = await client.request(`/api/scripts/${encodeURIComponent(id)}`, { method: 'GET', headers: client.getHeaders() }, 'get script');
  return parseContractResponse(getContract, raw);
}

export async function reviewVideoScript(
  client: PostEngineerClient,
  id: string,
  body: z.input<typeof ReviewVideoScriptBodySchema>,
): Promise<ResponseOf<typeof reviewContract>> {
  const raw = await client.request(
    `/api/scripts/${encodeURIComponent(id)}/review`,
    { method: 'POST', headers: client.getHeaders(), body: JSON.stringify(body) },
    'review script',
  );
  return parseContractResponse(reviewContract, raw);
}

export async function releaseVideoScript(
  client: PostEngineerClient,
  id: string,
  note: string | undefined,
): Promise<ResponseOf<typeof releaseContract>> {
  const raw = await client.request(
    `/api/scripts/${encodeURIComponent(id)}/release`,
    { method: 'POST', headers: client.getHeaders(), body: JSON.stringify(note === undefined ? {} : { note }) },
    'release script',
  );
  return parseContractResponse(releaseContract, raw);
}

export async function claimVideoScript(
  client: PostEngineerClient,
  personaId: string | undefined,
): Promise<ResponseOf<typeof claimContract>> {
  const raw = await client.request(
    '/api/scripts/claim',
    { method: 'POST', headers: client.getHeaders(), body: JSON.stringify(personaId === undefined ? {} : { personaId }) },
    'claim script',
  );
  return parseContractResponse(claimContract, raw);
}
