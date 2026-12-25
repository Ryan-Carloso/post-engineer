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
    startConnect: vi.fn(async () => 'https://api.whop.com/oauth/authorize?x=1'),
    disconnect: vi.fn(async () => undefined),
    requireConnection: vi.fn(async () => ({ business_id: 'biz_1' })),
    completeConnect: vi.fn(async () => ({ owner_id: 'owner-1', business_id: 'biz_1' })),
  },
  recordWebhookEvent: vi.fn(async () => true),
  markWebhookProcessed: vi.fn(async () => undefined),
  pickVariant: vi.fn(async () => undefined),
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
    whopCallback: {},
    whopPickVariant: {},
    whopDisconnect: {},
    whopConnect: {},
  },
}));
vi.mock('@/lib/api-error-reporting', () => ({
  withApiErrorReporting: (_route: string, handler: unknown) => handler,
  resolveReportingUserId: vi.fn(),
  markApiErrorReported: vi.fn(),
}));
vi.mock('@/lib/request-auth', () => ({
  requireWebSession: vi.fn(async () => ({ auth: { userId: 'owner-1' }, error: null })),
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
    startConnect = h.service.startConnect;
    disconnect = h.service.disconnect;
    requireConnection = h.service.requireConnection;
    completeConnect = h.service.completeConnect;
  },
}));
vi.mock('@/lib/whop/whop-store', () => ({
  WhopStore: class {
    recordWebhookEvent = h.recordWebhookEvent;
    markWebhookProcessed = h.markWebhookProcessed;
    pickVariant = h.pickVariant;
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
import { POST as connectPost } from '../connect/route';
import { POST as disconnectPost } from '../disconnect/route';
import { POST as pickVariantPost } from '../pick-variant/route';
import { GET as callbackGet } from '../../whop-auth/callback/route';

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

  it('connect, disconnect and pick-variant are web-session routes', async () => {
    const connect = await connectPost(
      jsonRequest('https://x.test/api/whop/connect', { personaId: PERSONA, businessId: 'biz_1' }),
    );
    expect(connect.status).toBe(200);
    await expect(connect.json()).resolves.toMatchObject({ authorizeUrl: expect.stringContaining('oauth/authorize') });
    const disconnect = await disconnectPost(jsonRequest('https://x.test/api/whop/disconnect', { personaId: PERSONA }));
    expect(disconnect.status).toBe(200);
    const pick = await pickVariantPost(
      jsonRequest('https://x.test/api/whop/pick-variant', { personaId: PERSONA, variantId: 'plan_1', productId: 'prod_1' }),
    );
    expect(pick.status).toBe(200);
    expect(h.pickVariant).toHaveBeenCalledWith(PERSONA, 'plan_1', 'prod_1');
  });

  it('callback completes connect for the session owner only', async () => {
    const ok = await callbackGet(new Request('https://x.test/api/whop-auth/callback?code=c&state=s'));
    expect(ok.status).toBe(200);
    expect(await ok.text()).toContain('whop-oauth-success');
    const missing = await callbackGet(new Request('https://x.test/api/whop-auth/callback'));
    expect(await missing.text()).toContain('whop-oauth-error');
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

describe('whop route schema boundaries', () => {
  it('rejects out-of-bound product variants and accepts edges', async () => {
    const post = (body: unknown) => productsPost(jsonRequest('https://x.test/api/whop/products', body));
    const base = { personaId: PERSONA, title: 'Alerts' };
    expect((await post({ ...base, title: '', variants: [{ currency: 'usd', initialPrice: '9.00' }] })).status).toBe(400);
    expect((await post({ ...base, title: 'x'.repeat(81), variants: [{ currency: 'usd', initialPrice: '9.00' }] })).status).toBe(400);
    expect((await post({ ...base, variants: [{ currency: 'US', initialPrice: '9.00' }] })).status).toBe(400);
    expect((await post({ ...base, variants: [{ currency: 'usdd', initialPrice: '9.00' }] })).status).toBe(400);
    expect((await post({ ...base, variants: [{ currency: 'usd', initialPrice: '9.999' }] })).status).toBe(400);
    expect((await post({ ...base, variants: [{ currency: 'usd', initialPrice: 'abc' }] })).status).toBe(400);
    expect(
      (await post({ ...base, variants: [{ currency: 'usd', initialPrice: '9.00', billingPeriodDays: 0 }] })).status,
    ).toBe(400);
    expect(
      (await post({ ...base, variants: [{ currency: 'usd', initialPrice: '9.00', billingPeriodDays: 1096 }] })).status,
    ).toBe(400);
    expect(
      (await post({ ...base, variants: [{ currency: 'usd', initialPrice: '9.00', trialPeriodDays: 366 }] })).status,
    ).toBe(400);
    expect(
      (await post({
        ...base,
        variants: Array.from({ length: 11 }, () => ({ currency: 'usd', initialPrice: '9.00' })),
      })).status,
    ).toBe(400);
    expect(
      (await post({
        ...base,
        title: 'x'.repeat(80),
        description: 'd'.repeat(1500),
        variants: [{ currency: 'usd', initialPrice: '9.00', renewalPrice: '9.00', billingPeriodDays: 1095, trialPeriodDays: 365 }],
      })).status,
    ).toBe(201);
  });

  it('rejects bad checkout variant and sales days bounds', async () => {
    const badVariant = await checkoutPost(
      jsonRequest('https://x.test/api/whop/checkout-links', { personaId: PERSONA, postId: POST, variantId: 'variant_1' }),
    );
    expect(badVariant.status).toBe(400);
    expect((await salesGet(new Request(`https://x.test/api/whop/sales?personaId=${PERSONA}&days=0`))).status).toBe(400);
    expect((await salesGet(new Request(`https://x.test/api/whop/sales?personaId=${PERSONA}&days=91`))).status).toBe(400);
    expect((await salesGet(new Request(`https://x.test/api/whop/sales?personaId=${PERSONA}&days=90`))).status).toBe(200);
    expect((await salesGet(new Request(`https://x.test/api/whop/sales?personaId=${PERSONA}&days=1`))).status).toBe(200);
  });

  it('connect and pick-variant reject invalid bodies', async () => {
    expect(
      (await connectPost(jsonRequest('https://x.test/api/whop/connect', { personaId: PERSONA, businessId: '' }))).status,
    ).toBe(400);
    expect(
      (await pickVariantPost(jsonRequest('https://x.test/api/whop/pick-variant', { personaId: PERSONA, variantId: 'x' })))
        .status,
    ).toBe(400);
  });
});

describe('whop route exact bodies', () => {
  it('exact success and error bodies', async () => {
    const status = await statusGet(new Request(`https://x.test/api/whop/status?personaId=${PERSONA}`));
    await expect(status.json()).resolves.toEqual({ success: true, connected: true, businessId: 'biz_1' });
    const badStatus = await statusGet(new Request('https://x.test/api/whop/status?personaId=nope'));
    expect(badStatus.status).toBe(400);
    await expect(badStatus.json()).resolves.toEqual({ success: false, error: 'personaId is required.' });
    const badProducts = await productsGet(new Request('https://x.test/api/whop/products'));
    expect(badProducts.status).toBe(400);
    await expect(badProducts.json()).resolves.toEqual({ success: false, error: 'personaId is required.' });
    const badSales = await salesGet(new Request('https://x.test/api/whop/sales'));
    expect(badSales.status).toBe(400);
    await expect(badSales.json()).resolves.toEqual({ success: false, error: 'personaId is required.' });
    const disconnect = await disconnectPost(jsonRequest('https://x.test/api/whop/disconnect', { personaId: PERSONA }));
    expect(disconnect.status).toBe(200);
    await expect(disconnect.json()).resolves.toEqual({ success: true });
    expect(h.service.disconnect).toHaveBeenCalledWith('owner-1', PERSONA);
    const pick = await pickVariantPost(
      jsonRequest('https://x.test/api/whop/pick-variant', { personaId: PERSONA, variantId: 'plan_7', productId: 'prod_7' }),
    );
    expect(pick.status).toBe(200);
    await expect(pick.json()).resolves.toEqual({ success: true, pickedVariantId: 'plan_7' });
    expect(h.pickVariant).toHaveBeenCalledWith(PERSONA, 'plan_7', 'prod_7');
    const connect = await connectPost(
      jsonRequest('https://x.test/api/whop/connect', { personaId: PERSONA, businessId: 'biz_2' }),
    );
    expect(connect.status).toBe(200);
    await expect(connect.json()).resolves.toEqual({
      success: true,
      authorizeUrl: 'https://api.whop.com/oauth/authorize?x=1',
    });
    expect(h.service.startConnect).toHaveBeenCalledWith('owner-1', PERSONA, 'biz_2');
  });

  it('sales defaults to 30 days and passes post filter', async () => {
    const res = await salesGet(new Request(`https://x.test/api/whop/sales?personaId=${PERSONA}&postId=${POST}`));
    expect(res.status).toBe(200);
    expect(h.service.sales).toHaveBeenCalledWith({ ownerId: 'owner-1', personaIds: [PERSONA], postId: POST, days: 30 });
    await expect(res.json()).resolves.toEqual({
      success: true,
      connection: { connected: true, businessId: 'biz_1' },
      days: 30,
      byCurrency: [],
      byPost: [],
    });
  });

  it('webhook rejects each missing signature header', async () => {
    for (const headers of [
      {},
      { 'webhook-id': 'msg_1' },
      { 'webhook-id': 'msg_1', 'webhook-timestamp': '1700000000' },
      { 'webhook-timestamp': '1700000000', 'webhook-signature': 'v1,abc' },
    ] as Array<Record<string, string>>) {
      const res = await webhookPost(
        new Request('https://x.test/api/whop/webhook', { method: 'POST', headers, body: '{}' }),
      );
      expect(res.status).toBe(400);
      await expect(res.json()).resolves.toEqual({ success: false, error: 'Missing webhook signature headers.' });
    }
    expect(h.service.processWebhookEvent).not.toHaveBeenCalled();
  });

  it('callback without code or state renders error popup', async () => {
    for (const url of [
      'https://x.test/api/whop-auth/callback',
      'https://x.test/api/whop-auth/callback?code=abc',
      'https://x.test/api/whop-auth/callback?state=xyz',
    ]) {
      const res = await callbackGet(new Request(url));
      expect(res.status).toBe(200);
      expect(await res.text()).toContain('error');
    }
    expect(h.service.completeConnect).not.toHaveBeenCalled();
  });
});
