import { beforeEach, describe, expect, it, vi } from 'vitest';

const PERSONA = '11111111-1111-4111-8111-111111111111';
const POST = '22222222-2222-4222-8222-222222222222';

const h = vi.hoisted(() => ({
  auth: { userId: 'owner-1', personaIds: null as string[] | null, keyId: 'key-1' },
  service: {
    status: vi.fn(async () => ({ connected: true, businessId: 'biz_1' })),
    listProducts: vi.fn(async () => ({ products: [] })),
    createProduct: vi.fn(async () => ({ productId: 'prod_1', variantIds: ['plan_1'] })),
    createCheckoutLink: vi.fn(async () => ({ checkoutConfigurationId: 'ch_1', url: 'https://whop.com/checkout/ch_1' })),
    sales: vi.fn(async () => ({ days: 30, byCurrency: [], byPost: [] })),
    processWebhookEvent: vi.fn(async () => undefined),
  },
  recordWebhookEvent: vi.fn(async () => true),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/rate-limit', () => ({
  applyRateLimit: vi.fn(async () => null),
  RATE_LIMITS: {
    whopStatus: {},
    whopProductRead: {},
    whopProductCreate: {},
    whopCheckoutCreate: {},
    whopSalesRead: {},
    whopWebhook: {},
  },
}));
vi.mock('@/lib/api-error-reporting', () => ({
  withApiErrorReporting: (_route: string, handler: unknown) => handler,
  resolveReportingUserId: vi.fn(),
  markApiErrorReported: vi.fn(),
}));
vi.mock('@/lib/persona-route-auth', () => ({
  personaRouteSession: vi.fn(async () => h.auth),
}));
vi.mock('@/lib/whop/whop-service', () => ({
  WhopService: class {
    status = h.service.status;
    listProducts = h.service.listProducts;
    createProduct = h.service.createProduct;
    createCheckoutLink = h.service.createCheckoutLink;
    sales = h.service.sales;
    processWebhookEvent = h.service.processWebhookEvent;
  },
}));
vi.mock('@/lib/whop/whop-store', () => ({
  WhopStore: class {
    recordWebhookEvent = h.recordWebhookEvent;
  },
}));
vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), generateLogId: vi.fn(() => 'log-1') },
}));

import { GET as statusGet } from '../status/route';
import { GET as productsGet, POST as productsPost } from '../products/route';
import { POST as checkoutPost } from '../checkout-links/route';
import { GET as salesGet } from '../sales/route';
import { POST as webhookPost } from '../webhook/route';

function jsonRequest(url: string, body: unknown): Request {
  return new Request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  h.auth.personaIds = null;
  vi.clearAllMocks();
  h.recordWebhookEvent.mockResolvedValue(true);
});

describe('whop routes', () => {
  it('status returns connection state and validates personaId', async () => {
    const ok = await statusGet(new Request(`https://x.test/api/whop/status?personaId=${PERSONA}`));
    expect(ok.status).toBe(200);
    await expect(ok.json()).resolves.toMatchObject({ success: true, connected: true });
    const bad = await statusGet(new Request('https://x.test/api/whop/status'));
    expect(bad.status).toBe(400);
  });

  it('scoped key outside persona scope is denied fail-closed', async () => {
    h.auth.personaIds = ['33333333-3333-4333-8333-333333333333'];
    const denied = await statusGet(new Request(`https://x.test/api/whop/status?personaId=${PERSONA}`));
    expect(denied.status).toBe(403);
    expect(h.service.status).not.toHaveBeenCalled();
  });

  it('products list and create', async () => {
    const list = await productsGet(new Request(`https://x.test/api/whop/products?personaId=${PERSONA}`));
    expect(list.status).toBe(200);
    const created = await productsPost(
      jsonRequest('https://x.test/api/whop/products', {
        personaId: PERSONA,
        title: 'Alerts',
        variants: [{ currency: 'usd', initialPrice: '9.00' }],
      }),
    );
    expect(created.status).toBe(201);
    await expect(created.json()).resolves.toMatchObject({ productId: 'prod_1' });
    const invalid = await productsPost(
      jsonRequest('https://x.test/api/whop/products', { personaId: PERSONA, title: 'Alerts', variants: [], extra: 1 }),
    );
    expect(invalid.status).toBe(400);
  });

  it('checkout link create rejects agent-supplied metadata', async () => {
    const created = await checkoutPost(
      jsonRequest('https://x.test/api/whop/checkout-links', { personaId: PERSONA, postId: POST, variantId: 'plan_1' }),
    );
    expect(created.status).toBe(201);
    const invalid = await checkoutPost(
      jsonRequest('https://x.test/api/whop/checkout-links', {
        personaId: PERSONA,
        postId: POST,
        variantId: 'plan_1',
        metadata: { persona_id: 'attacker' },
      }),
    );
    expect(invalid.status).toBe(400);
  });

  it('sales returns connection plus aggregates', async () => {
    const response = await salesGet(new Request(`https://x.test/api/whop/sales?personaId=${PERSONA}&days=30`));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ success: true, connection: { connected: true } });
  });

  it('webhook rejects missing signature headers', async () => {
    const response = await webhookPost(jsonRequest('https://x.test/api/whop/webhook', { type: 'payment.succeeded' }));
    expect(response.status).toBe(400);
  });

  it('webhook rejects bad signature and accepts signed duplicate', async () => {
    process.env.WHOP_CLIENT_ID = 'client-1';
    process.env.WHOP_CLIENT_SECRET = 'secret-1';
    process.env.WHOP_WEBHOOK_SECRET = 'ws_test';
    const { createHmac } = await import('node:crypto');
    const body = JSON.stringify({ type: 'payment.succeeded', account_id: 'biz_1', data: { id: 'pay_1' } });
    const timestamp = String(Math.floor(Date.now() / 1000));
    const digest = createHmac('sha256', 'ws_test').update('wh_1.' + timestamp + '.' + body).digest('base64');
    const signature = 'v1,' + digest;
    const signed = (sig: string) =>
      new Request('https://x.test/api/whop/webhook', {
        method: 'POST',
        headers: { 'webhook-id': 'wh_1', 'webhook-timestamp': timestamp, 'webhook-signature': sig },
        body,
      });
    expect((await webhookPost(signed('v1,bad'))).status).toBe(401);
    h.recordWebhookEvent.mockResolvedValue(false);
    const duplicate = await webhookPost(signed(signature));
    expect(duplicate.status).toBe(200);
    await expect(duplicate.json()).resolves.toMatchObject({ duplicate: true });
    expect(h.service.processWebhookEvent).not.toHaveBeenCalled();
  });
});
