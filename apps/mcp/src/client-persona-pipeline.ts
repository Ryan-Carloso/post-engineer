import type { PostEngineerClient } from './client.js';
import { parseContractResponse } from './contract-response.js';
import type { ResponseOf } from './contracts/endpoint.js';
import {
  claimPipelineItem,
  enqueuePipelineItem,
  getPersonaPipeline,
  rejectPipelineItem,
  savePersonaPipeline,
  submitPipelineItem,
  type PersonaPipelineGraph,
} from './contracts/persona-pipeline.js';

export async function readPersonaPipeline(
  client: PostEngineerClient,
  personaId: string,
): Promise<ResponseOf<typeof getPersonaPipeline>> {
  const raw = await client.request(
    `/api/persona/pipeline?personaId=${encodeURIComponent(personaId)}`,
    { method: 'GET', headers: client.getHeaders() },
    'read persona pipeline',
  );
  return parseContractResponse(getPersonaPipeline, raw);
}

export async function writePersonaPipeline(
  client: PostEngineerClient,
  personaId: string,
  graph: PersonaPipelineGraph,
): Promise<ResponseOf<typeof savePersonaPipeline>> {
  const raw = await client.request(
    '/api/persona/pipeline',
    { method: 'PUT', headers: client.getHeaders(), body: JSON.stringify({ personaId, nodes: graph.nodes, edges: graph.edges }) },
    'save persona pipeline',
  );
  return parseContractResponse(savePersonaPipeline, raw);
}

export async function enqueuePersonaPipelineItem(
  client: PostEngineerClient,
  personaId: string,
  text: string | undefined,
): Promise<ResponseOf<typeof enqueuePipelineItem>> {
  const raw = await client.request(
    '/api/pipeline/items',
    { method: 'POST', headers: client.getHeaders(), body: JSON.stringify({ personaId, ...(text === undefined ? {} : { text }) }) },
    'enqueue pipeline item',
  );
  return parseContractResponse(enqueuePipelineItem, raw);
}

export async function claimPersonaPipelineItem(
  client: PostEngineerClient,
  personaId: string,
  nodeId: string,
): Promise<ResponseOf<typeof claimPipelineItem>> {
  const raw = await client.request(
    '/api/pipeline/claim',
    { method: 'POST', headers: client.getHeaders(), body: JSON.stringify({ personaId, nodeId }) },
    'claim pipeline item',
  );
  return parseContractResponse(claimPipelineItem, raw);
}

export async function submitPersonaPipelineItem(
  client: PostEngineerClient,
  itemId: string,
  text: string,
): Promise<ResponseOf<typeof submitPipelineItem>> {
  const raw = await client.request(
    '/api/pipeline/submit',
    { method: 'POST', headers: client.getHeaders(), body: JSON.stringify({ itemId, text }) },
    'submit pipeline item',
  );
  return parseContractResponse(submitPipelineItem, raw);
}

export async function rejectPersonaPipelineItem(
  client: PostEngineerClient,
  itemId: string,
  comment: string,
): Promise<ResponseOf<typeof rejectPipelineItem>> {
  const raw = await client.request(
    '/api/pipeline/reject',
    { method: 'POST', headers: client.getHeaders(), body: JSON.stringify({ itemId, comment }) },
    'reject pipeline item',
  );
  return parseContractResponse(rejectPipelineItem, raw);
}
