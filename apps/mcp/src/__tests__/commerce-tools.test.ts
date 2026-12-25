import { describe, expect, it, vi } from 'vitest';
import type { PostEngineerClient } from '../client.js';
import {
  handleCommerceCheckoutLink,
  handleCommerceCreateProduct,
  handleCommerceProducts,
  handleCommerceSales,
  handleCommerceStatus,
} from '../tools-commerce.js';

vi.mock('../analytics.js', () => ({
  mcpTelemetryHeaders: () => ({}),
  withTelemetryHeaders: (_headers: unknown, run: () => Promise<unknown>) => run(),
  withToolCall: (_tool: string, _action: string, run: () => Promise<unknown>) => run(),
  withTracking: (_toolName: string, handler: (args: unknown) => Promise<unknown>) => async (args: unknown) => handler(args),
}));

function fakeClient() {
  const calls: Array<{ path: string; init: { method?: string; body?: string } }> = [];
  const client = {
    getHeaders: () => ({ authorization: 'Bearer test' }),
    request: async (path: string, init: { method?: string; body?: string }) => {
      calls.push({ path, init });
      return { ok: true, path };
    },
  } as unknown as PostEngineerClient;
  return { client, calls };
}

describe('commerce tools', () => {
  it('status, products and sales hit the whop read endpoints', async () => {
    const { client, calls } = fakeClient();
    await handleCommerceStatus(client, { personaId: 'persona-1' });
    await handleCommerceProducts(client, { personaId: 'persona-1' });
    const sales = await handleCommerceSales(client, { personaId: 'persona-1', postId: 'post-1', days: 30 });
    expect(calls.map((call) => call.path)).toEqual([
      '/api/whop/status?personaId=persona-1',
      '/api/whop/products?personaId=persona-1',
      '/api/whop/sales?personaId=persona-1&postId=post-1&days=30',
    ]);
    expect(JSON.stringify(sales)).toContain('ok');
  });

  it('create_product and checkout_link post bodies with guidance', async () => {
    const { client, calls } = fakeClient();
    const created = await handleCommerceCreateProduct(client, {
      personaId: 'persona-1',
      title: 'Alerts',
      variants: [{ currency: 'usd', initialPrice: '9.00' }],
    });
    const link = await handleCommerceCheckoutLink(client, {
      personaId: 'persona-1',
      postId: 'post-1',
      variantId: 'plan_1',
    });
    expect(calls[0].path).toBe('/api/whop/products');
    expect(calls[0].init.method).toBe('POST');
    expect(calls[1].path).toBe('/api/whop/checkout-links');
    expect(JSON.stringify(created)).toContain('pick one variant');
    expect(JSON.stringify(link)).toContain('first comment');
  });
});
