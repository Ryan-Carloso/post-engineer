import type { PostEngineerClient } from './client.js';
import { parseContractResponse } from './contract-response.js';
import {
  createUserPrompt as createUserPromptContract,
  deleteUserPrompt as deleteUserPromptContract,
  getPromptPersonas as getPromptPersonasContract,
  getPromptVersion as getPromptVersionContract,
  legacyPromptKind,
  listPromptVersions as listPromptVersionsContract,
  restorePromptVersion as restorePromptVersionContract,
  setPromptPersonas as setPromptPersonasContract,
  updateUserPrompt as updateUserPromptContract,
} from './contracts/prompts.js';
import type { BodyOf, ResponseOf } from './contracts/endpoint.js';

function withPromptKind<Result extends { prompt: { kind?: unknown } }>(result: Result): Result {
  return { ...result, prompt: { ...result.prompt, kind: legacyPromptKind(result.prompt.kind) } };
}

export async function createUserPrompt(
  client: PostEngineerClient,
  prompt: BodyOf<typeof createUserPromptContract>,
): Promise<ResponseOf<typeof createUserPromptContract>> {
  const raw = await client.request(
    '/api/prompts',
    { method: 'POST', headers: client.getHeaders(), body: JSON.stringify(prompt) },
    'create prompt',
  );
  return withPromptKind(parseContractResponse(createUserPromptContract, raw));
}

export async function updateUserPrompt(
  client: PostEngineerClient,
  slug: string,
  changes: BodyOf<typeof updateUserPromptContract>,
): Promise<ResponseOf<typeof updateUserPromptContract>> {
  const raw = await client.request(
    `/api/prompts/${encodeURIComponent(slug)}`,
    { method: 'PATCH', headers: client.getHeaders(), body: JSON.stringify(changes) },
    'update prompt',
  );
  return withPromptKind(parseContractResponse(updateUserPromptContract, raw));
}

export async function deleteUserPrompt(
  client: PostEngineerClient,
  slug: string,
): Promise<ResponseOf<typeof deleteUserPromptContract>> {
  const raw = await client.request(
    `/api/prompts/${encodeURIComponent(slug)}`,
    { method: 'DELETE', headers: client.getHeaders() },
    'delete prompt',
  );
  return parseContractResponse(deleteUserPromptContract, raw);
}

export interface PromptVersionsRequest {
  version?: number;
  limit?: number;
  before?: number;
}

export async function listPromptVersions(
  client: PostEngineerClient,
  slug: string,
  options: PromptVersionsRequest,
): Promise<ResponseOf<typeof listPromptVersionsContract> | ResponseOf<typeof getPromptVersionContract>> {
  if (options.version !== undefined) {
    const raw = await client.request(
      `/api/prompts/${encodeURIComponent(slug)}/versions/${options.version}`,
      { method: 'GET', headers: client.getHeaders() },
      'get prompt version',
    );
    const result = parseContractResponse(getPromptVersionContract, raw);
    return { ...result, version: { ...result.version, kind: legacyPromptKind(result.version.kind) } };
  }
  const params = new URLSearchParams();
  if (options.limit !== undefined) params.set('limit', String(options.limit));
  if (options.before !== undefined) params.set('before', String(options.before));
  const search = params.size > 0 ? `?${params.toString()}` : '';
  const raw = await client.request(
    `/api/prompts/${encodeURIComponent(slug)}/versions${search}`,
    { method: 'GET', headers: client.getHeaders() },
    'list prompt versions',
  );
  const result = parseContractResponse(listPromptVersionsContract, raw);
  return {
    ...result,
    versions: result.versions.map((version) => ({ ...version, kind: legacyPromptKind(version.kind) })),
  };
}

export async function restorePromptVersion(
  client: PostEngineerClient,
  slug: string,
  version: number,
  expectedCurrentVersion: number,
): Promise<ResponseOf<typeof restorePromptVersionContract>> {
  const body: BodyOf<typeof restorePromptVersionContract> = { expectedCurrentVersion };
  const raw = await client.request(
    `/api/prompts/${encodeURIComponent(slug)}/versions/${version}/restore`,
    { method: 'POST', headers: client.getHeaders(), body: JSON.stringify(body) },
    'restore prompt version',
  );
  return withPromptKind(parseContractResponse(restorePromptVersionContract, raw));
}

export async function getPromptPersonas(
  client: PostEngineerClient,
  slug: string,
): Promise<ResponseOf<typeof getPromptPersonasContract>> {
  const raw = await client.request(
    `/api/prompts/${encodeURIComponent(slug)}/personas`,
    { method: 'GET', headers: client.getHeaders() },
    'list prompt personas',
  );
  return parseContractResponse(getPromptPersonasContract, raw);
}

export async function setPromptPersonas(
  client: PostEngineerClient,
  slug: string,
  personaIds: string[],
): Promise<ResponseOf<typeof setPromptPersonasContract>> {
  const body: BodyOf<typeof setPromptPersonasContract> = { personaIds };
  const raw = await client.request(
    `/api/prompts/${encodeURIComponent(slug)}/personas`,
    { method: 'PUT', headers: client.getHeaders(), body: JSON.stringify(body) },
    'set prompt personas',
  );
  return parseContractResponse(setPromptPersonasContract, raw);
}
