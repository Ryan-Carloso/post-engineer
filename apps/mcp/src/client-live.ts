import type { PostEngineerClient } from './client.js';
import type { BodyOf, ResponseOf } from './contracts/endpoint.js';
import { parseContractResponse } from './contract-response.js';
import {
  createLive as createLiveContract,
  endLive as endLiveContract,
  getLive as getLiveContract,
  mintLivePairingCode as mintLivePairingCodeContract,
} from './contracts/live.js';

export async function createLive(
  client: PostEngineerClient,
  body: BodyOf<typeof createLiveContract>,
): Promise<ResponseOf<typeof createLiveContract>> {
  const raw = await client.request(
    '/api/live',
    {
      method: 'POST',
      headers: client.getHeaders(),
      body: JSON.stringify(body),
    },
    'create live session',
  );
  return parseContractResponse(createLiveContract, raw);
}

export async function getLive(
  client: PostEngineerClient,
  id: string,
): Promise<ResponseOf<typeof getLiveContract>> {
  const raw = await client.request(
    `/api/live/${encodeURIComponent(id)}`,
    { method: 'GET', headers: client.getHeaders() },
    'get live session',
  );
  return parseContractResponse(getLiveContract, raw);
}

export async function endLive(
  client: PostEngineerClient,
  id: string,
): Promise<ResponseOf<typeof endLiveContract>> {
  const raw = await client.request(
    `/api/live/${encodeURIComponent(id)}/end`,
    { method: 'POST', headers: client.getHeaders() },
    'end live session',
  );
  return parseContractResponse(endLiveContract, raw);
}

export async function mintLivePairingCode(
  client: PostEngineerClient,
  id: string,
): Promise<ResponseOf<typeof mintLivePairingCodeContract>> {
  const raw = await client.request(
    `/api/live/${encodeURIComponent(id)}/pairing`,
    { method: 'POST', headers: client.getHeaders() },
    'mint live pairing code',
  );
  return parseContractResponse(mintLivePairingCodeContract, raw);
}
