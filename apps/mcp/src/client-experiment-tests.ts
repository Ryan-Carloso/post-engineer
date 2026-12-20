import type { PostEngineerClient } from './client.js';
import { parseContractResponse } from './contract-response.js';
import type { BodyOf, ResponseOf } from './contracts/endpoint.js';
import {
  listExperimentTests as listExperimentTestsContract,
  nextExperimentVariant as nextExperimentVariantContract,
  queueExperimentTest as queueExperimentTestContract,
  stopExperimentTest as stopExperimentTestContract,
} from './contracts/experiment-tests.js';

export async function listExperimentTests(
  client: PostEngineerClient,
  personaId: string,
): Promise<ResponseOf<typeof listExperimentTestsContract>> {
  const raw = await client.request(
    `/api/experiments/tests?personaId=${encodeURIComponent(personaId)}`,
    { method: 'GET', headers: client.getHeaders() },
    'list tests',
  );
  return parseContractResponse(listExperimentTestsContract, raw);
}

export async function queueExperimentTest(
  client: PostEngineerClient,
  body: BodyOf<typeof queueExperimentTestContract>,
): Promise<ResponseOf<typeof queueExperimentTestContract>> {
  const raw = await client.request(
    '/api/experiments/tests',
    { method: 'POST', headers: client.getHeaders(), body: JSON.stringify(body) },
    'queue a test',
  );
  return parseContractResponse(queueExperimentTestContract, raw);
}

export async function nextExperimentVariant(
  client: PostEngineerClient,
  body: BodyOf<typeof nextExperimentVariantContract>,
): Promise<ResponseOf<typeof nextExperimentVariantContract>> {
  const raw = await client.request(
    '/api/experiments/tests/next-variant',
    { method: 'POST', headers: client.getHeaders(), body: JSON.stringify(body) },
    'get the next test variant',
  );
  return parseContractResponse(nextExperimentVariantContract, raw);
}

export async function stopExperimentTest(
  client: PostEngineerClient,
  id: string,
): Promise<ResponseOf<typeof stopExperimentTestContract>> {
  const raw = await client.request(
    `/api/experiments/tests/${encodeURIComponent(id)}/stop`,
    { method: 'POST', headers: client.getHeaders() },
    'stop a test',
  );
  return parseContractResponse(stopExperimentTestContract, raw);
}
