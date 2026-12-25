import type { PostEngineerClient } from './client.js';

export async function whopStatus(client: PostEngineerClient, personaId: string): Promise<unknown> {
  return client.request(
    `/api/whop/status?personaId=${encodeURIComponent(personaId)}`,
    { method: 'GET', headers: client.getHeaders() },
    'read Whop connection status',
  );
}

export async function whopProducts(client: PostEngineerClient, personaId: string): Promise<unknown> {
  return client.request(
    `/api/whop/products?personaId=${encodeURIComponent(personaId)}`,
    { method: 'GET', headers: client.getHeaders() },
    'list Whop products',
  );
}

export async function whopSales(
  client: PostEngineerClient,
  input: { personaId: string; postId?: string; days?: number },
): Promise<unknown> {
  const params = new URLSearchParams({ personaId: input.personaId });
  if (input.postId !== undefined) params.set('postId', input.postId);
  if (input.days !== undefined) params.set('days', String(input.days));
  return client.request(
    `/api/whop/sales?${params.toString()}`,
    { method: 'GET', headers: client.getHeaders() },
    'read Whop sales',
  );
}

export async function whopCreateProduct(client: PostEngineerClient, body: Record<string, unknown>): Promise<unknown> {
  return client.request(
    '/api/whop/products',
    { method: 'POST', headers: client.getHeaders(), body: JSON.stringify(body) },
    'create Whop product',
  );
}

export async function whopCreateCheckoutLink(
  client: PostEngineerClient,
  body: Record<string, unknown>,
): Promise<unknown> {
  return client.request(
    '/api/whop/checkout-links',
    { method: 'POST', headers: client.getHeaders(), body: JSON.stringify(body) },
    'create Whop tracked checkout link',
  );
}
