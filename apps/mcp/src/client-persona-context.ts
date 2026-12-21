import type { PostEngineerClient } from './client.js';
import { parseContractResponse } from './contract-response.js';
import type { ResponseOf } from './contracts/endpoint.js';
import { getPersonaContext as getPersonaContextContract } from './contracts/persona-context.js';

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
