import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encryptJson } from '@/lib/token-crypto';
import { WhopService } from '@/lib/whop/whop-service';
import { encryptWhopTokens } from '@/lib/whop/whop-tokens';
import type { WhopStore } from '@/lib/whop/whop-store';

const WHOP_CTX = { ownerId: 'owner-1', businessId: 'biz_1' };
const VERIFIER_CTX = { purpose: 'whop-code-verifier', userId: 'owner-1', provider: 'whop', accountId: 'persona-1' } as const;

function fakeStore(overrides: Record<string, unknown>): WhopStore {
  return overrides as unknown as WhopStore;
}

function connection(overrides: Record<string, unknown> = {}) {
  return {
    owner_id: 'owner-1',
    persona_id: 'persona-1',
    business_id: 'biz_1',
    business_name: 'CheckTheFilings',
    encrypted_tokens: encryptWhopTokens(
      {
        accessToken: 'access-1',
        refreshToken: 'refresh-1',
        expiresAt: Date.now() + 3_600_000,
      },
      WHOP_CTX,
    ),
    status: 'connected',
    picked_variant_id: 'plan_1',
    picked_product_id: 'prod_1',
    reconnect_count: 0,
    ...overrides,
  };
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } });
}

beforeEach(() => {
  process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  process.env.WHOP_CLIENT_ID = 'client-1';
  process.env.WHOP_CLIENT_SECRET = 'secret-1';
  process.env.WHOP_WEBHOOK_SECRET = 'ws_test';
  process.env.NEXT_PUBLIC_APP_URL = 'https://post-engineer.com';
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('whop connect flow', () => {
  it('starts connect with PKCE and rejects bad business or foreign persona', async () => {
    const saved: Record<string, unknown>[] = [];
    const service = new WhopService(
      fakeStore({
        personaOwner: async () => 'owner-1',
        connectionForBusiness: async () => null,
        saveOAuthState: async (row: Record<string, unknown>) => saved.push(row),
      }),
    );
    const url = await service.startConnect('owner-1', 'persona-1', 'biz_1');
    expect(url).toContain('https://api.whop.com/oauth/authorize?');
    expect(url).toContain('company_id=biz_1');
    expect(url).toContain('code_challenge_method=S256');
    expect(saved).toHaveLength(1);
    await expect(service.startConnect('owner-1', 'persona-1', 'nope')).rejects.toThrow('biz_');
    await expect(service.startConnect('other', 'persona-1', 'biz_1')).rejects.toThrow('Persona not found');
  });

  it('rejects connect as not configured instead of failing upstream when credentials are missing', async () => {
    delete process.env.WHOP_CLIENT_ID;
    const saved: Record<string, unknown>[] = [];
    const service = new WhopService(
      fakeStore({
        personaOwner: async () => 'owner-1',
        connectionForBusiness: async () => null,
        saveOAuthState: async (row: Record<string, unknown>) => saved.push(row),
      }),
    );
    await expect(service.startConnect('owner-1', 'persona-1', 'biz_1')).rejects.toMatchObject({
      code: 'WHOP_NOT_CONFIGURED',
      status: 503,
    });
    expect(saved).toHaveLength(0);
  });

  it('rejects a business already connected to another persona', async () => {
    const service = new WhopService(
      fakeStore({
        personaOwner: async () => 'owner-1',
        connectionForBusiness: async () => ({ persona_id: 'persona-2' }),
      }),
    );
    await expect(service.startConnect('owner-1', 'persona-1', 'biz_1')).rejects.toThrow('already connected');
  });

  it('completes connect, exchanges code and keeps picked variant on reconnect', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('/oauth/token')) {
        return jsonResponse({ access_token: 'access-2', refresh_token: 'refresh-2', expires_in: 3600 });
      }
      return jsonResponse({ id: 'biz_1', title: 'CheckTheFilings' });
    });
    vi.stubGlobal('fetch', fetchMock);
    const upserted: Record<string, unknown>[] = [];
    const service = new WhopService(
      fakeStore({
        consumeOAuthState: async () => ({
          owner_id: 'owner-1',
          persona_id: 'persona-1',
          encrypted_code_verifier: encryptJson({ verifier: 'verifier-1', business_id: 'biz_1' }, VERIFIER_CTX),
          expires_at: new Date(Date.now() + 60_000).toISOString(),
        }),
        connectionForBusiness: async () => null,
        connectionForPersona: async () => connection(),
        upsertConnection: async (row: Record<string, unknown>) => {
          upserted.push(row);
          return row;
        },
      }),
    );
    const row = await service.completeConnect('owner-1', 'code-1', 'state-1');
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/accounts/me'))).toBe(true);
    expect(row).toMatchObject({ business_id: 'biz_1', business_name: 'CheckTheFilings', picked_variant_id: 'plan_1', reconnect_count: 1 });
    expect(upserted[0].encrypted_tokens).not.toContain('refresh-2');
  });

  it('refuses a connect that Whop answered for another business', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        url.includes('/oauth/token')
          ? jsonResponse({ access_token: 'access-2', refresh_token: 'refresh-2', expires_in: 3600 })
          : jsonResponse({ id: 'biz_2', title: 'Other' }),
      ),
    );
    const upsertConnection = vi.fn();
    const service = new WhopService(
      fakeStore({
        consumeOAuthState: async () => ({
          owner_id: 'owner-1',
          persona_id: 'persona-1',
          encrypted_code_verifier: encryptJson({ verifier: 'verifier-1', business_id: 'biz_1' }, VERIFIER_CTX),
          expires_at: new Date(Date.now() + 60_000).toISOString(),
        }),
        connectionForBusiness: async () => null,
        connectionForPersona: async () => null,
        upsertConnection,
      }),
    );
    await expect(service.completeConnect('owner-1', 'code-1', 'state-1')).rejects.toMatchObject({
      code: 'WHOP_BUSINESS_MISMATCH',
      status: 409,
    });
    expect(upsertConnection).not.toHaveBeenCalled();
  });

  it('refuses a connect when Whop does not confirm the business id (#1414)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        url.includes('/oauth/token')
          ? jsonResponse({ access_token: 'access-2', refresh_token: 'refresh-2', expires_in: 3600 })
          : jsonResponse({ title: 'NoIdBusiness' }),
      ),
    );
    const upsertConnection = vi.fn();
    const service = new WhopService(
      fakeStore({
        consumeOAuthState: async () => ({
          owner_id: 'owner-1',
          persona_id: 'persona-1',
          encrypted_code_verifier: encryptJson({ verifier: 'verifier-1', business_id: 'biz_1' }, VERIFIER_CTX),
          expires_at: new Date(Date.now() + 60_000).toISOString(),
        }),
        connectionForBusiness: async () => null,
        connectionForPersona: async () => null,
        upsertConnection,
      }),
    );
    await expect(service.completeConnect('owner-1', 'code-1', 'state-1')).rejects.toMatchObject({
      code: 'WHOP_BUSINESS_MISMATCH',
      status: 409,
    });
    expect(upsertConnection).not.toHaveBeenCalled();
  });

  it('rejects expired or unknown connect state', async () => {
    const service = new WhopService(fakeStore({ consumeOAuthState: async () => null }));
    await expect(service.completeConnect('owner-1', 'code', 'state')).rejects.toThrow('invalid or expired');
  });

  it('refuses another user\'s connect state before exchanging the code', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const upsertConnection = vi.fn();
    const consumeOAuthState = vi.fn(async (_hash: string, ownerId: string) =>
      ownerId === 'owner-1'
        ? {
          owner_id: 'owner-1',
          persona_id: 'persona-1',
          encrypted_code_verifier: encryptJson({ verifier: 'verifier-1', business_id: 'biz_1' }, VERIFIER_CTX),
          expires_at: new Date(Date.now() + 60_000).toISOString(),
        }
        : null,
    );
    const service = new WhopService(fakeStore({ consumeOAuthState, upsertConnection }));
    await expect(service.completeConnect('owner-2', 'code', 'state')).rejects.toThrow('invalid or expired');
    expect(consumeOAuthState).toHaveBeenCalledWith(expect.any(String), 'owner-2');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(upsertConnection).not.toHaveBeenCalled();
  });

  function connectService() {
    return new WhopService(
      fakeStore({
        consumeOAuthState: async () => ({
          owner_id: 'owner-1',
          persona_id: 'persona-1',
          encrypted_code_verifier: encryptJson({ verifier: 'verifier-1', business_id: 'biz_1' }, VERIFIER_CTX),
          expires_at: new Date(Date.now() + 60_000).toISOString(),
        }),
        connectionForBusiness: async () => null,
        connectionForPersona: async () => connection(),
        upsertConnection: async (row: Record<string, unknown>) => row,
      }),
    );
  }

  it('completeConnect failure at the token exchange is named token_exchange with sanitized detail (#1305)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse(
          { error: 'invalid_client', error_description: 'company mismatch', access_token: 'fake-access-token-value' },
          403,
        ),
      ),
    );
    const error: unknown = await connectService()
      .completeConnect('owner-1', 'code-1', 'state-1')
      .catch((caught: unknown) => caught);
    expect(error).toMatchObject({ name: 'WhopApiError', status: 403, step: 'token_exchange', businessId: 'biz_1' });
    expect((error as Error).message).not.toContain('company mismatch');
    expect(((error as Error).cause as Error).message).toContain('company mismatch');
    expect(((error as Error).cause as Error).message).not.toContain('fake-access-token-value');
  });

  it('completeConnect failure at the account fetch is named account_fetch, not token_exchange (#1305)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.includes('/oauth/token')) {
          return jsonResponse({ access_token: 'access-2', refresh_token: 'refresh-2', expires_in: 3600 });
        }
        return jsonResponse({ error: 'insufficient_scope', error_description: 'member read missing' }, 403);
      }),
    );
    const error: unknown = await connectService()
      .completeConnect('owner-1', 'code-1', 'state-1')
      .catch((caught: unknown) => caught);
    expect(error).toMatchObject({ name: 'WhopApiError', status: 403, step: 'account_fetch', businessId: 'biz_1' });
    expect((error as Error).message).toContain('GET /accounts/me');
    expect((error as Error).message).not.toContain('insufficient_scope');
    expect(((error as Error).cause as Error).message).toContain('insufficient_scope');
  });

  it('refresh failure keeps the sanitized upstream detail on the WhopServiceError cause', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse(
          { error: 'invalid_grant', error_description: 'refresh token dead upstream', refresh_token: 'fake-refresh-token-value' },
          401,
        ),
      ),
    );
    const service = new WhopService(fakeStore({ markNeedsReconnect: async () => undefined }));
    const expired = connection({
      persona_id: 'persona-refresh-cause',
      encrypted_tokens: encryptWhopTokens({ accessToken: 'old', refreshToken: 'refresh-1', expiresAt: Date.now() - 1000 }, WHOP_CTX),
    });
    const error: unknown = await service.accessToken(expired as never).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: 'WHOP_NEEDS_RECONNECT', status: 409 });
    const cause = (error as { cause?: unknown }).cause;
    expect(cause).toMatchObject({ name: 'WhopApiError', step: 'token_refresh', status: 401 });
    expect((cause as Error).message).not.toContain('refresh token dead upstream');
    expect(((cause as Error).cause as Error).message).toContain('refresh token dead upstream');
    expect(((cause as Error).cause as Error).message).not.toContain('fake-refresh-token-value');
  });
});

describe('whop status and disconnect', () => {
  it('reports disconnected and connected status', async () => {
    const empty = new WhopService(
      fakeStore({ personaOwner: async () => 'owner-1', connectionForPersona: async () => null }),
    );
    await expect(empty.status('owner-1', 'persona-1')).resolves.toEqual({ connected: false });
    const full = new WhopService(
      fakeStore({ personaOwner: async () => 'owner-1', connectionForPersona: async () => connection() }),
    );
    await expect(full.status('owner-1', 'persona-1')).resolves.toMatchObject({
      connected: true,
      businessId: 'biz_1',
      pickedVariantId: 'plan_1',
    });
    await expect(full.status('other', 'persona-1')).rejects.toThrow('Persona not found');
  });

  it('disconnect revokes best-effort and always deletes locally', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({}, 500)));
    const deleted: string[] = [];
    const service = new WhopService(
      fakeStore({
        personaOwner: async () => 'owner-1',
        connectionForPersona: async () => connection(),
        deleteConnection: async (personaId: string) => deleted.push(personaId),
      }),
    );
    await service.disconnect('owner-1', 'persona-1');
    expect(deleted).toEqual(['persona-1']);
  });
});

describe('whop token refresh', () => {
  it('returns fresh token without refresh and rejects needs_reconnect', async () => {
    const service = new WhopService(fakeStore({}));
    await expect(service.accessToken(connection() as never)).resolves.toBe('access-1');
    await expect(
      service.accessToken(connection({ status: 'needs_reconnect' }) as never),
    ).rejects.toThrow('needs reconnect');
  });

  it('refreshes expired token with CAS rotation', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ access_token: 'access-9', refresh_token: 'refresh-9', expires_in: 3600 })),
    );
    const rotated: unknown[] = [];
    const service = new WhopService(
      fakeStore({
        rotateTokensCas: async (...args: unknown[]) => {
          rotated.push(args);
          return true;
        },
      }),
    );
    const expired = connection({
      encrypted_tokens: encryptWhopTokens({ accessToken: 'old', refreshToken: 'refresh-1', expiresAt: Date.now() - 1000 }, WHOP_CTX),
    });
    await expect(service.accessToken(expired as never)).resolves.toBe('access-9');
    expect(rotated).toHaveLength(1);
  });

  it('marks needs_reconnect when refresh fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({}, 401)));
    const marked: string[] = [];
    const service = new WhopService(
      fakeStore({ markNeedsReconnect: async (personaId: string) => marked.push(personaId) }),
    );
    const expired = connection({
      persona_id: 'persona-refresh-fail',
      encrypted_tokens: encryptWhopTokens({ accessToken: 'old', refreshToken: 'refresh-1', expiresAt: Date.now() - 1000 }, WHOP_CTX),
    });
    await expect(service.accessToken(expired as never)).rejects.toThrow('needs reconnect');
    expect(marked).toEqual(['persona-refresh-fail']);
  });
});

describe('whop products and checkout links', () => {
  it('lists products of the connected business', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ data: [{ id: 'prod_1', title: 'Alerts', visibility: 'visible' }] })),
    );
    const service = new WhopService(
      fakeStore({ personaOwner: async () => 'owner-1', connectionForPersona: async () => connection() }),
    );
    await expect(service.listProducts('owner-1', 'persona-1')).resolves.toMatchObject({
      businessId: 'biz_1',
      products: [{ productId: 'prod_1', title: 'Alerts' }],
    });
  });

  it('creates product and variant directly with idempotency keys', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        calls.push({ url, init });
        if (url.endsWith('/products')) return jsonResponse({ id: 'prod_9' });
        return jsonResponse({ id: 'plan_9' });
      }),
    );
    const updates: Record<string, unknown>[] = [];
    const service = new WhopService(
      fakeStore({
        personaOwner: async () => 'owner-1',
        connectionForPersona: async () => connection(),
        intentFor: async () => null,
        insertIntent: async (row: Record<string, unknown>) => ({ id: 'intent-1', product_id: null, variant_ids: [], ...row }),
        updateIntent: async (_id: string, patch: Record<string, unknown>) => updates.push(patch),
      }),
    );
    const created = await service.createProduct({
      ownerId: 'owner-1',
      personaId: 'persona-1',
      title: 'CheckTheFilings Alerts',
      variants: [{ currency: 'usd', initialPrice: '9.00', renewalPrice: '9.00', billingPeriodDays: 30, trialPeriodDays: 7 }],
    });
    expect(created).toMatchObject({ productId: 'prod_9', variantIds: ['plan_9'] });
    expect(calls).toHaveLength(2);
    expect(JSON.stringify(calls.map((call) => call.init.headers))).toContain('Idempotency-Key');
    expect(updates.at(-1)).toMatchObject({ status: 'completed' });
  });

  it('resumes an existing intent without recreating the product', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ id: 'plan_9' })));
    const service = new WhopService(
      fakeStore({
        personaOwner: async () => 'owner-1',
        connectionForPersona: async () => connection(),
        intentFor: async () => ({ id: 'intent-1', idempotency_key: 'key-1', business_id: 'biz_1', product_id: 'prod_9', variant_ids: [] }),
        updateIntent: async () => undefined,
      }),
    );
    const created = await service.createProduct({
      ownerId: 'owner-1',
      personaId: 'persona-1',
      title: 'CheckTheFilings Alerts',
      variants: [{ currency: 'usd', initialPrice: '9.00' }],
    });
    expect(created.variantIds).toEqual(['plan_9']);
  });

  it('creates tracked checkout link only for the picked variant and own post', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ id: 'ch_9', purchase_url: 'https://whop.com/checkout/ch_9' })),
    );
    const service = new WhopService(
      fakeStore({
        personaOwner: async () => 'owner-1',
        connectionForPersona: async () => connection(),
        postOwnerAndPersona: async () => ({ ownerId: 'owner-1', personaId: 'persona-1' }),
        linkForPostVariant: async () => null,
        insertLink: async (row: Record<string, unknown>) => row,
      }),
    );
    await expect(
      service.createCheckoutLink({ ownerId: 'owner-1', personaId: 'persona-1', postId: 'post-1', variantId: 'plan_1' }),
    ).resolves.toMatchObject({ checkoutConfigurationId: 'ch_9', url: 'https://whop.com/checkout/ch_9' });
    await expect(
      service.createCheckoutLink({ ownerId: 'owner-1', personaId: 'persona-1', postId: 'post-1', variantId: 'plan_2' }),
    ).rejects.toThrow('not the picked variant');
  });

  it('returns existing checkout link without a new Whop call', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({}));
    vi.stubGlobal('fetch', fetchMock);
    const service = new WhopService(
      fakeStore({
        personaOwner: async () => 'owner-1',
        connectionForPersona: async () => connection(),
        postOwnerAndPersona: async () => ({ ownerId: 'owner-1', personaId: 'persona-1' }),
        linkForPostVariant: async () => ({ checkout_configuration_id: 'ch_1', url: 'https://whop.com/checkout/ch_1', variant_id: 'plan_1' }),
      }),
    );
    await expect(
      service.createCheckoutLink({ ownerId: 'owner-1', personaId: 'persona-1', postId: 'post-1', variantId: 'plan_1' }),
    ).resolves.toMatchObject({ checkoutConfigurationId: 'ch_1' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('whop webhook kinds', () => {
  function ledgerService(extra: Record<string, unknown> = {}) {
    const inserted: Record<string, unknown>[] = [];
    const service = new WhopService(
      fakeStore({
        linkForCheckout: async () => ({ owner_id: 'owner-1', persona_id: 'persona-1', post_id: 'post-1', business_id: 'biz_1' }),
        connectionForPersona: async () => connection(),
        ledgerForMembership: async () => null,
        ledgerForPayment: async () => ({ owner_id: 'owner-1', persona_id: 'persona-1', post_id: 'post-1', business_id: 'biz_1', credited: true }),
        insertLedger: async (row: Record<string, unknown>) => {
          inserted.push(row);
          return true;
        },
        ledgerForDispute: async (disputeId: string, businessId: string) =>
          inserted.filter((row) => row.dispute_id === disputeId && row.business_id === businessId),
        applyPendingAdjustments: async () => undefined,
        ...extra,
      }),
    );
    return { service, inserted };
  }

  it('classifies renewal, failed and pending payments', async () => {
    const { service, inserted } = ledgerService();
    const base = { account_id: 'biz_1', data: { id: 'pay_1', checkout_configuration_id: 'ch_1', total: { amount: '9.00', currency: 'usd' } } };
    await service.processWebhookEvent({ ...base, type: 'payment.succeeded', data: { ...base.data, billing_reason: 'subscription_cycle' } });
    await service.processWebhookEvent({ ...base, type: 'payment.failed', data: { ...base.data, id: 'pay_2' } });
    await service.processWebhookEvent({ ...base, type: 'payment.pending', data: { ...base.data, id: 'pay_3' } });
    expect(inserted.map((row) => row.kind)).toEqual(['renewal', 'failed_payment', 'pending_payment']);
  });

  const membershipOrigin = { owner_id: 'owner-1', persona_id: 'persona-1', post_id: 'post-1', business_id: 'biz_1', credited: true };
  const renewalEvent = {
    type: 'payment.succeeded',
    account_id: 'biz_1',
    data: { id: 'pay_renewal', membership_id: 'mem_1', billing_reason: 'subscription_cycle', total: { amount: '9.00', currency: 'usd' } },
  };

  it('credits a membership renewal to the origin persona while it still holds the business (#1414)', async () => {
    const { service, inserted } = ledgerService({ ledgerForMembership: async () => membershipOrigin });
    await service.processWebhookEvent(renewalEvent);
    expect(inserted[0]).toMatchObject({
      kind: 'renewal',
      credited: true,
      owner_id: 'owner-1',
      persona_id: 'persona-1',
      post_id: 'post-1',
      amount: '9.00',
    });
  });

  it('does not credit a membership renewal after the origin persona disconnects (#1414)', async () => {
    const applyPendingAdjustments = vi.fn(async () => undefined);
    const { service, inserted } = ledgerService({
      ledgerForMembership: async () => membershipOrigin,
      connectionForPersona: async () => null,
      connectionForBusiness: async () => null,
      applyPendingAdjustments,
    });
    await service.processWebhookEvent(renewalEvent);
    expect(inserted[0]).toMatchObject({ kind: 'renewal', credited: false, amount: '9.00' });
    expect(applyPendingAdjustments).not.toHaveBeenCalled();
  });

  it('leaves the former owner out of a renewal after another persona takes the business (#1414)', async () => {
    const { service, inserted } = ledgerService({
      ledgerForMembership: async () => membershipOrigin,
      connectionForPersona: async () => null,
      connectionForBusiness: async () => ({ owner_id: 'owner-2', persona_id: 'persona-2', business_id: 'biz_1' }),
    });
    await service.processWebhookEvent(renewalEvent);
    expect(inserted[0]).toMatchObject({
      kind: 'renewal',
      credited: false,
      owner_id: null,
      persona_id: null,
      post_id: null,
      amount: '9.00',
    });
  });

  it('records trial membership and dispute with fee row', async () => {
    const { service, inserted } = ledgerService();
    await service.processWebhookEvent({
      type: 'membership.created',
      account_id: 'biz_1',
      data: { id: 'mem_1', checkout_configuration_id: 'ch_1', status: 'trialing' },
    });
    await service.processWebhookEvent({
      type: 'dispute.updated',
      account_id: 'biz_1',
      data: {
        id: 'dp_1',
        payment_id: 'pay_1',
        status: 'lost',
        amount: 9,
        currency: 'usd',
        fee: { amount: '15.00', currency: 'usd' },
        fee_charged: true,
      },
    });
    expect(inserted.map((row) => row.kind)).toEqual(['trial_started', 'dispute', 'dispute_fee']);
    expect(inserted[1].amount).toBe('-9.00');
    expect(inserted[2].amount).toBe('-15.00');
  });

  it('charges a dispute and its fee once across status changes', async () => {
    const { service, inserted } = ledgerService();
    for (const status of ['needs_response', 'under_review', 'lost']) {
      await service.processWebhookEvent({
        type: 'dispute.updated',
        account_id: 'biz_1',
        data: { id: 'dp_1', payment_id: 'pay_1', status, amount: 9, fee: { amount: '15.00' }, fee_charged: true },
      });
    }
    expect(inserted.map((row) => [row.kind, row.status, row.amount])).toEqual([
      ['dispute', 'needs_response', '-9.00'],
      ['dispute_fee', 'charged', '-15.00'],
      ['dispute', 'under_review', '0.00'],
      ['dispute', 'lost', '0.00'],
    ]);
  });

  it('sales clamps days and delegates to the store', async () => {
    const service = new WhopService(fakeStore({ personaIdsOwnedBy: async (_owner: string, ids: string[]) => ids, salesRows: async () => [] }));
    await expect(service.sales({ ownerId: 'owner-1', personaIds: ['persona-1'], days: 999 })).resolves.toMatchObject({ days: 90 });
  });

  it('reconcile backfills recent payments and survives one bad connection', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({
          data: [
            { id: 'pay_failed', status: 'failed', total: { amount: '9.00', currency: 'usd' } },
            {
              id: 'pay_1',
              status: 'succeeded',
              checkout_configuration_id: 'ch_1',
              billing_reason: 'subscription_create',
              total: { amount: '9.00', currency: 'usd' },
            },
          ],
        }),
      ),
    );
    const { service, inserted } = ledgerService({
      allConnections: async () => [connection(), connection({ persona_id: 'persona-2', status: 'needs_reconnect' })],
    });
    await expect(service.reconcile()).resolves.toEqual({ connections: 2, backfilled: 1 });
    expect(inserted[0]).toMatchObject({ kind: 'new_sale', credited: true });
  });
});
