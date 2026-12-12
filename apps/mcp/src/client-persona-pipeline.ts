import type { PostEngineerClient } from './client.js';
import { parseContractResponse } from './contract-response.js';
import type { ResponseOf } from './contracts/endpoint.js';
import {
  claimPipelineItem,
  decidePipelineItem,
  enqueuePipelineItem,
  getPersonaPipeline,
  rejectPipelineItem,
  savePersonaPipeline,
  submitPipelineItem,
  type PersonaPipelineGraph,
  type PipelineDecision,
  type PipelinePayload,
} from './contracts/persona-pipeline.js';

export interface PipelineTarget {
  pipeline?: string;
}

export interface SavePipelineTarget extends PipelineTarget {
  name?: string;
  isDefault?: boolean;
}

export interface EnqueueTarget extends PipelineTarget {
  item?: PipelinePayload;
}

export async function readPersonaPipeline(
  client: PostEngineerClient,
  personaId: string,
  target: PipelineTarget = {},
): Promise<ResponseOf<typeof getPersonaPipeline>> {
  const params = new URLSearchParams({ personaId });
  if (target.pipeline !== undefined) params.set('pipeline', target.pipeline);
  const raw = await client.request(
    `/api/persona/pipeline?${params.toString()}`,
    { method: 'GET', headers: client.getHeaders() },
    'read persona pipeline',
  );
  return parseContractResponse(getPersonaPipeline, raw);
}

export async function writePersonaPipeline(
  client: PostEngineerClient,
  personaId: string,
  graph: PersonaPipelineGraph,
  target: SavePipelineTarget = {},
): Promise<ResponseOf<typeof savePersonaPipeline>> {
  const raw = await client.request(
    '/api/persona/pipeline',
    {
      method: 'PUT',
      headers: client.getHeaders(),
      body: JSON.stringify({
        personaId,
        ...(target.pipeline === undefined ? {} : { pipeline: target.pipeline }),
        ...(target.name === undefined ? {} : { name: target.name }),
        ...(target.isDefault === undefined ? {} : { isDefault: target.isDefault }),
        nodes: graph.nodes,
        edges: graph.edges,
      }),
    },
    'save persona pipeline',
  );
  return parseContractResponse(savePersonaPipeline, raw);
}

export async function enqueuePersonaPipelineItem(
  client: PostEngineerClient,
  personaId: string,
  target: EnqueueTarget = {},
): Promise<ResponseOf<typeof enqueuePipelineItem>> {
  const raw = await client.request(
    '/api/pipeline/items',
    {
      method: 'POST',
      headers: client.getHeaders(),
      body: JSON.stringify({
        personaId,
        ...(target.pipeline === undefined ? {} : { pipeline: target.pipeline }),
        ...(target.item === undefined ? {} : { item: target.item }),
      }),
    },
    'enqueue pipeline item',
  );
  return parseContractResponse(enqueuePipelineItem, raw);
}

export async function claimPersonaPipelineItem(
  client: PostEngineerClient,
  personaId: string,
  nodeId: string,
  pipeline?: string,
): Promise<ResponseOf<typeof claimPipelineItem>> {
  const raw = await client.request(
    '/api/pipeline/claim',
    {
      method: 'POST',
      headers: client.getHeaders(),
      body: JSON.stringify({ personaId, nodeId, ...(pipeline === undefined ? {} : { pipeline }) }),
    },
    'claim pipeline item',
  );
  return parseContractResponse(claimPipelineItem, raw);
}

export async function submitPersonaPipelineItem(
  client: PostEngineerClient,
  itemId: string,
  items: PipelinePayload[],
): Promise<ResponseOf<typeof submitPipelineItem>> {
  const raw = await client.request(
    '/api/pipeline/submit',
    { method: 'POST', headers: client.getHeaders(), body: JSON.stringify({ itemId, items }) },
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

export async function decidePersonaPipelineItem(
  client: PostEngineerClient,
  itemId: string,
  decision: PipelineDecision,
  comment?: string,
): Promise<ResponseOf<typeof decidePipelineItem>> {
  const raw = await client.request(
    '/api/pipeline/decide',
    {
      method: 'POST',
      headers: client.getHeaders(),
      body: JSON.stringify({ itemId, decision, ...(comment === undefined ? {} : { comment }) }),
    },
    'decide pipeline item',
  );
  return parseContractResponse(decidePipelineItem, raw);
}
