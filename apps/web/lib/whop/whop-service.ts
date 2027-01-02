import 'server-only';

import crypto from 'crypto';
import { decryptJson, encryptJson } from '@/lib/token-crypto';
import { decryptWhopTokens, encryptWhopTokens, refreshInFlight } from './whop-tokens';
import { logger } from '@/lib/logger';
import {
  classifyBillingReason,
  disputeLedgerAmount,
  whopAccountName,
  extractWhopEvent,
  negateDecimalString,
  refundLedgerAmount,
  slugifyProductTitle,
  type WhopEventData,
  type WhopLedgerKind,
} from './whop-core';
import {
  buildWhopAuthorizeUrl,
  exchangeWhopCode,
  isWhopConfigured,
  refreshWhopTokens,
  revokeWhopToken,
  whopApi,
} from './whop-client';
import { WhopStore, type WhopConnectionRow } from './whop-store';
import { summarizeSales, validateCreateProductInput, variantRequestBody, type VariantInput } from './whop-sales';

export { summarizeSales, validateVariantInput } from './whop-sales';
export type { VariantInput };

import { WhopServiceError } from './whop-errors';

export class WhopService {
  private readonly store: WhopStore;

  constructor(store: WhopStore = new WhopStore()) {
    this.store = store;
  }

  async startConnect(ownerId: string, personaId: string, businessId: string): Promise<string> {
    if (!/^biz_[A-Za-z0-9]+$/.test(businessId)) {
      throw new WhopServiceError('VALIDATION_FAILED', 'businessId must be a Whop business id (biz_...).', 400);
    }
    const personaOwner = await this.store.personaOwner(personaId);
    if (personaOwner !== ownerId) throw new WhopServiceError('PERSONA_NOT_FOUND', 'Persona not found.', 404);
    if (!isWhopConfigured()) {
      throw new WhopServiceError('WHOP_NOT_CONFIGURED', 'Whop is not configured on this server.', 503);
    }
    const existing = await this.store.connectionForBusiness(businessId);
    if (existing !== null && existing.persona_id !== personaId) {
      throw new WhopServiceError('WHOP_BUSINESS_ALREADY_CONNECTED', 'This Whop business is already connected.', 409);
    }
    const state = crypto.randomBytes(32).toString('base64url');
    const codeVerifier = crypto.randomBytes(32).toString('base64url');
    await this.store.saveOAuthState({
      state_hash: crypto.createHash('sha256').update(state).digest('hex'),
      owner_id: ownerId,
      persona_id: personaId,
      encrypted_code_verifier: encryptJson({ verifier: codeVerifier, business_id: businessId }, { purpose: 'whop-code-verifier', userId: ownerId, provider: 'whop', accountId: personaId }),
      expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
    });
    return buildWhopAuthorizeUrl({ businessId, state, codeVerifier });
  }

  async completeConnect(ownerId: string, code: string, state: string): Promise<WhopConnectionRow> {
    const stateHash = crypto.createHash('sha256').update(state).digest('hex');
    const row = await this.store.consumeOAuthState(stateHash, ownerId);
    if (row === null || new Date(row.expires_at).getTime() < Date.now()) {
      throw new WhopServiceError('WHOP_OAUTH_STATE_INVALID', 'Whop connect state is invalid or expired.', 400);
    }
    const payload = decryptJson(row.encrypted_code_verifier, { purpose: 'whop-code-verifier', userId: row.owner_id, provider: 'whop', accountId: row.persona_id });
    const verifier = payload.verifier;
    const businessId = payload.business_id;
    if (typeof verifier !== 'string' || typeof businessId !== 'string') {
      throw new WhopServiceError('WHOP_OAUTH_STATE_INVALID', 'Whop connect state is invalid.', 400);
    }
    const existing = await this.store.connectionForBusiness(businessId);
    if (existing !== null && existing.persona_id !== row.persona_id) {
      throw new WhopServiceError('WHOP_BUSINESS_ALREADY_CONNECTED', 'This Whop business is already connected.', 409);
    }
    const tokens = await exchangeWhopCode(code, verifier, businessId);
    const account = await whopApi(tokens.accessToken, 'GET', '/accounts/me', undefined, undefined, { step: 'account_fetch', businessId });
    if (typeof account.id !== 'string' || account.id !== businessId) {
      throw new WhopServiceError('WHOP_BUSINESS_MISMATCH', 'Whop did not confirm the connected business. Check the business ID and try again.', 409);
    }
    const previous = await this.store.connectionForPersona(row.persona_id);
    return this.store.upsertConnection({
      owner_id: row.owner_id,
      persona_id: row.persona_id,
      business_id: businessId,
      business_name: whopAccountName(account),
      encrypted_tokens: encryptWhopTokens(tokens, { ownerId, businessId }),
      status: 'connected',
      picked_variant_id: previous?.business_id === businessId ? previous.picked_variant_id : null,
      picked_product_id: previous?.business_id === businessId ? previous.picked_product_id : null,
      reconnect_count: (previous?.reconnect_count ?? 0) + (previous === null ? 0 : 1),
      updated_at: new Date().toISOString(),
    });
  }

  async disconnect(ownerId: string, personaId: string): Promise<void> {
    const connection = await this.requireConnection(ownerId, personaId);
    if (connection.encrypted_tokens !== null) {
      try {
        await revokeWhopToken(decryptWhopTokens(connection.encrypted_tokens, { ownerId: connection.owner_id, businessId: connection.business_id }).refreshToken);
      } catch (error) {
        logger.warn('[whop] revoke failed during disconnect; local tokens deleted anyway', {
          persona_id: personaId,
          detail: error instanceof Error ? error.message : 'unknown revoke error',
        });
      }
    }
    await this.store.deleteConnection(personaId);
  }

  async status(ownerId: string, personaId: string) {
    const personaOwner = await this.store.personaOwner(personaId);
    if (personaOwner !== ownerId) throw new WhopServiceError('PERSONA_NOT_FOUND', 'Persona not found.', 404);
    const connection = await this.store.connectionForPersona(personaId);
    if (connection === null) return { connected: false as const };
    return {
      connected: true as const,
      businessId: connection.business_id,
      businessName: connection.business_name,
      status: connection.status,
      pickedVariantId: connection.picked_variant_id,
      pickedProductId: connection.picked_product_id,
    };
  }

  async requireConnection(ownerId: string, personaId: string): Promise<WhopConnectionRow> {
    const personaOwner = await this.store.personaOwner(personaId);
    if (personaOwner !== ownerId) throw new WhopServiceError('PERSONA_NOT_FOUND', 'Persona not found.', 404);
    const connection = await this.store.connectionForPersona(personaId);
    if (connection === null) {
      throw new WhopServiceError('WHOP_NOT_CONNECTED', 'This persona has no Whop business connected.', 409);
    }
    return connection;
  }

  async accessToken(connection: WhopConnectionRow): Promise<string> {
    if (connection.encrypted_tokens === null || connection.status === 'needs_reconnect') {
      throw new WhopServiceError('WHOP_NEEDS_RECONNECT', 'Whop connection needs reconnect.', 409);
    }
    const tokens = decryptWhopTokens(connection.encrypted_tokens, { ownerId: connection.owner_id, businessId: connection.business_id });
    if (tokens.expiresAt > Date.now() + 60_000) return tokens.accessToken;
    const inFlight = refreshInFlight.get(connection.persona_id);
    if (inFlight !== undefined) return inFlight;
    const encryptedBefore = connection.encrypted_tokens;
    const refresh = (async () => {
      try {
        const next = await refreshWhopTokens(tokens.refreshToken, connection.business_id);
        const rotated = await this.store.rotateTokensCas(connection.persona_id, encryptedBefore, encryptWhopTokens(next, { ownerId: connection.owner_id, businessId: connection.business_id }));
        if (!rotated) {
          const current = await this.store.connectionForPersona(connection.persona_id);
          if (current?.encrypted_tokens) return decryptWhopTokens(current.encrypted_tokens, { ownerId: current.owner_id, businessId: current.business_id }).accessToken;
          throw new WhopServiceError('WHOP_NEEDS_RECONNECT', 'Whop connection needs reconnect.', 409);
        }
        return next.accessToken;
      } catch (error) {
        await this.store.markNeedsReconnect(connection.persona_id);
        throw error instanceof WhopServiceError
          ? error
          : new WhopServiceError('WHOP_NEEDS_RECONNECT', 'Whop connection needs reconnect.', 409, error);
      } finally {
        refreshInFlight.delete(connection.persona_id);
      }
    })();
    refreshInFlight.set(connection.persona_id, refresh);
    return refresh;
  }

  async listProducts(ownerId: string, personaId: string) {
    const connection = await this.requireConnection(ownerId, personaId);
    const token = await this.accessToken(connection);
    const payload = await whopApi(token, 'GET', `/products?account_id=${encodeURIComponent(connection.business_id)}&first=50`, undefined, undefined, { step: 'list_products', businessId: connection.business_id });
    const rows = Array.isArray(payload.data) ? payload.data : [];
    return {
      businessId: connection.business_id,
      status: connection.status,
      pickedVariantId: connection.picked_variant_id,
      products: rows.map((row) => {
        const record = row as Record<string, unknown>;
        return {
          productId: typeof record.id === 'string' ? record.id : null,
          title: typeof record.title === 'string' ? record.title : null,
          visibility: typeof record.visibility === 'string' ? record.visibility : null,
        };
      }),
    };
  }

  async createProduct(input: {
    ownerId: string;
    personaId: string;
    title: string;
    description?: string;
    variants: VariantInput[];
    createdByKeyId?: string;
  }) {
    validateCreateProductInput(input.title, input.variants);
    const connection = await this.requireConnection(input.ownerId, input.personaId);
    const token = await this.accessToken(connection);
    const slug = slugifyProductTitle(input.title);
    let intent = await this.store.intentFor(input.personaId, slug);
    if (intent !== null && intent.business_id !== connection.business_id) {
      await this.store.deleteIntent(intent.id);
      intent = null;
    }
    if (intent === null) {
      intent = await this.store.insertIntent({
        owner_id: input.ownerId,
        persona_id: input.personaId,
        business_id: connection.business_id,
        slug,
        idempotency_key: crypto.randomUUID(),
        title: input.title,
        currency: input.variants[0].currency,
        billing_shape: input.variants,
        created_by_key_id: input.createdByKeyId ?? null,
      });
    }
    let productId = intent.product_id;
    if (productId === null) {
      const product = await whopApi(
        token,
        'POST',
        '/products',
        {
          account_id: connection.business_id,
          title: input.title,
          ...(input.description === undefined ? {} : { description: input.description.slice(0, 1500) }),
          visibility: 'visible',
          metadata: { persona_id: input.personaId, post_engineer_slug: slug },
        },
        `${intent.idempotency_key}-product`,
        { step: 'create_product', businessId: connection.business_id },
      );
      productId = typeof product.id === 'string' ? product.id : null;
      if (productId === null) throw new WhopServiceError('WHOP_CREATE_FAILED', 'Whop did not return a product id.', 502);
      await this.store.updateIntent(intent.id, { product_id: productId, status: 'product_created' });
    }
    const variantIds = await this.createVariants(token, connection, input, intent, productId);
    await this.store.updateIntent(intent.id, { variant_ids: variantIds, status: 'completed' });
    return {
      productId,
      variantIds,
      businessId: connection.business_id,
      nextStep: 'The user must pick one variant in the Post Engineer UI before tracked checkout links can be created.',
    };
  }

  private async createVariants(
    token: string,
    connection: WhopConnectionRow,
    input: { personaId: string; variants: VariantInput[] },
    intent: { id: string; idempotency_key: string; variant_ids: unknown },
    productId: string,
  ): Promise<string[]> {
    const existingVariantIds = Array.isArray(intent.variant_ids)
      ? intent.variant_ids.filter((value): value is string => typeof value === 'string')
      : [];
    const variantIds = [...existingVariantIds];
    for (let index = variantIds.length; index < input.variants.length; index += 1) {
      const variant = input.variants[index];
      const created = await whopApi(
        token,
        'POST',
        '/variants',
        variantRequestBody(connection.business_id, productId, input.personaId, variant),
        `${intent.idempotency_key}-variant-${index}`,
        { step: 'create_variant', businessId: connection.business_id },
      );
      const variantId = typeof created.id === 'string' ? created.id : null;
      if (variantId === null) throw new WhopServiceError('WHOP_CREATE_FAILED', 'Whop did not return a variant id.', 502);
      variantIds.push(variantId);
      await this.store.updateIntent(intent.id, { variant_ids: variantIds, status: 'product_created' });
    }
    return variantIds;
  }

  async createCheckoutLink(input: { ownerId: string; personaId: string; postId: string; variantId: string }) {
    const connection = await this.requireConnection(input.ownerId, input.personaId);
    if (connection.picked_variant_id === null) {
      throw new WhopServiceError('WHOP_VARIANT_NOT_PICKED', 'Pick a Whop variant in the UI first.', 409);
    }
    if (input.variantId !== connection.picked_variant_id) {
      throw new WhopServiceError('WHOP_VARIANT_NOT_PICKED', 'variantId is not the picked variant for this persona.', 409);
    }
    const post = await this.store.postOwnerAndPersona(input.postId);
    if (post === null || post.ownerId !== input.ownerId || post.personaId !== input.personaId) {
      throw new WhopServiceError('POST_NOT_FOUND', 'Post not found for this persona.', 404);
    }
    const existing = await this.store.linkForPostVariant(input.postId, input.variantId);
    if (existing !== null) {
      return { checkoutConfigurationId: existing.checkout_configuration_id, url: existing.url, variantId: existing.variant_id };
    }
    const token = await this.accessToken(connection);
    const created = await whopApi(
      token,
      'POST',
      '/checkout_configurations',
      {
        account_id: connection.business_id,
        variant_id: input.variantId,
        metadata: { post_id: input.postId, persona_id: input.personaId },
      },
      `checkout-${input.postId}-${input.variantId}`,
      { step: 'create_checkout_configuration', businessId: connection.business_id },
    );
    const checkoutId = typeof created.id === 'string' ? created.id : null;
    let url: string | null = null;
    if (typeof created.purchase_url === 'string') url = created.purchase_url;
    else if (typeof created.url === 'string') url = created.url;
    else if (checkoutId !== null) url = `https://whop.com/checkout/${checkoutId}`;
    if (checkoutId === null || url === null) {
      throw new WhopServiceError('WHOP_CREATE_FAILED', 'Whop did not return a checkout configuration.', 502);
    }
    const link = await this.store.insertLink({
      owner_id: input.ownerId,
      persona_id: input.personaId,
      business_id: connection.business_id,
      variant_id: input.variantId,
      post_id: input.postId,
      checkout_configuration_id: checkoutId,
      url,
    });
    return { checkoutConfigurationId: link.checkout_configuration_id, url: link.url, variantId: link.variant_id };
  }

  async sales(input: { ownerId: string; personaIds: string[]; postId?: string; days: number }) {
    const days = Math.min(Math.max(input.days, 1), 90);
    const ownedPersonaIds = await this.store.personaIdsOwnedBy(input.ownerId, input.personaIds);
    if (ownedPersonaIds.length === 0) return summarizeSales([], days);
    const rows = await this.store.salesRows({
      personaIds: ownedPersonaIds,
      postId: input.postId,
      sinceIso: new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString(),
      limit: 500,
    });
    return summarizeSales(rows, days);
  }

  async processWebhookEvent(payload: unknown): Promise<void> {
    const event = extractWhopEvent(payload);
    if (event.businessId === null || event.eventType === '') return;
    if (event.eventType.startsWith('payment.')) return this.processPayment(event);
    if (event.eventType.startsWith('refund.')) return this.processAdjustment(event, 'refund');
    if (event.eventType.startsWith('dispute.')) return this.processAdjustment(event, 'dispute');
    if (event.eventType.startsWith('membership.')) return this.processMembership(event);
  }

  private async attributionFor(event: WhopEventData) {
    if (event.checkoutConfigurationId !== null) {
      const link = await this.store.linkForCheckout(event.checkoutConfigurationId);
      if (link !== null && link.business_id === event.businessId) {
        const connection = await this.store.connectionForPersona(link.persona_id);
        const credited = connection !== null && connection.business_id === event.businessId;
        return { ownerId: link.owner_id, personaId: link.persona_id, postId: link.post_id, credited };
      }
      return null;
    }
    if (event.membershipId !== null) {
      const origin = await this.store.ledgerForMembership(event.membershipId);
      if (origin !== null && origin.business_id === event.businessId && origin.owner_id !== null && origin.persona_id !== null && origin.post_id !== null) {
        const { owner_id: ownerId, persona_id: personaId, post_id: postId, credited } = origin;
        return this.attributionForMembership({ ownerId, personaId, postId, credited }, event.businessId);
      }
    }
    return null;
  }

  private async attributionForMembership(
    origin: { ownerId: string; personaId: string; postId: string; credited: boolean },
    businessId: string,
  ) {
    const connection = await this.store.connectionForPersona(origin.personaId);
    if (connection !== null && connection.business_id === businessId) {
      return { ownerId: origin.ownerId, personaId: origin.personaId, postId: origin.postId, credited: origin.credited };
    }
    const holder = await this.store.connectionForBusiness(businessId);
    if (holder !== null && holder.persona_id !== origin.personaId) {
      return { ownerId: null, personaId: null, postId: null, credited: false };
    }
    return { ownerId: origin.ownerId, personaId: origin.personaId, postId: origin.postId, credited: false };
  }

  private async processPayment(event: WhopEventData): Promise<void> {
    if (event.paymentId === null) return;
    const attribution = await this.attributionFor(event);
    const succeeded = event.eventType === 'payment.succeeded';
    let kind: WhopLedgerKind;
    if (succeeded && attribution === null) kind = 'uncredited';
    else if (succeeded) kind = classifyBillingReason(event.billingReason);
    else if (event.eventType === 'payment.failed') kind = 'failed_payment';
    else kind = 'pending_payment';
    const credited = succeeded && attribution !== null && attribution.credited && kind !== 'uncredited';
    const inserted = await this.store.insertLedger({
      owner_id: attribution?.ownerId ?? null,
      persona_id: attribution?.personaId ?? null,
      business_id: event.businessId,
      post_id: attribution?.postId ?? null,
      payment_id: event.paymentId,
      membership_id: event.membershipId,
      checkout_configuration_id: event.checkoutConfigurationId,
      event_type: event.eventType,
      kind,
      billing_reason: event.billingReason,
      status: event.status,
      amount: succeeded ? (event.amount ?? '0.00') : '0.00',
      currency: event.currency,
      credited,
    });
    if (
      inserted && credited && attribution !== null && attribution.ownerId !== null && attribution.personaId !== null && attribution.postId !== null
    ) {
      await this.store.applyPendingAdjustments(event.paymentId, attribution.ownerId, attribution.personaId, attribution.postId);
    }
  }

  private async processMembership(event: WhopEventData): Promise<void> {
    if (event.membershipId === null) return;
    const attribution = await this.attributionFor(event);
    if (attribution === null) return;
    await this.store.insertLedger({
      owner_id: attribution.ownerId,
      persona_id: attribution.personaId,
      business_id: event.businessId,
      post_id: attribution.postId,
      membership_id: event.membershipId,
      checkout_configuration_id: event.checkoutConfigurationId,
      event_type: event.eventType,
      kind: 'trial_started',
      status: event.status,
      amount: '0.00',
      currency: event.currency,
      credited: attribution.credited,
    });
  }

  private async processAdjustment(event: WhopEventData, adjustmentKind: 'refund' | 'dispute'): Promise<void> {
    const originRaw = event.paymentId === null ? null : await this.store.ledgerForPayment(event.paymentId);
    const origin = originRaw !== null && originRaw.business_id === event.businessId ? originRaw : null;
    const pending = origin === null;
    const status = event.status ?? 'unknown';
    const recorded = event.disputeId === null ? [] : await this.store.ledgerForDispute(event.disputeId, event.businessId);
    const signed =
      adjustmentKind === 'refund' ? refundLedgerAmount(status, event.amount) : disputeLedgerAmount(status, event.amount, recorded);
    await this.store.insertLedger({
      owner_id: origin?.owner_id ?? null,
      persona_id: origin?.persona_id ?? null,
      business_id: event.businessId,
      post_id: origin?.post_id ?? null,
      payment_id: event.paymentId,
      membership_id: event.membershipId,
      event_type: event.eventType,
      kind: adjustmentKind,
      status,
      refund_id: event.refundId,
      dispute_id: event.disputeId,
      amount: signed,
      currency: event.currency,
      credited: origin?.credited ?? false,
      pending_adjustment: pending,
    });
    const feeRecorded = recorded.some((entry) => entry.kind === 'dispute_fee');
    if (adjustmentKind === 'dispute' && event.disputeFeeCharged && event.disputeFee !== null && !feeRecorded) {
      await this.store.insertLedger({
        owner_id: origin?.owner_id ?? null,
        persona_id: origin?.persona_id ?? null,
        business_id: event.businessId,
        post_id: origin?.post_id ?? null,
        payment_id: event.paymentId,
        event_type: event.eventType,
        kind: 'dispute_fee',
        status: 'charged',
        dispute_id: event.disputeId,
        amount: negateDecimalString(event.disputeFee),
        currency: event.currency,
        credited: origin?.credited ?? false,
        pending_adjustment: pending,
      });
    }
  }

  async reconcile(): Promise<{ connections: number; backfilled: number }> {
    const connections = await this.store.allConnections();
    let backfilled = 0;
    for (const connection of connections) {
      try {
        const token = await this.accessToken(connection);
        const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
        const payload = await whopApi(
          token,
          'GET',
          `/payments?account_id=${encodeURIComponent(connection.business_id)}&created_after=${encodeURIComponent(since)}&first=100`,
          undefined, undefined, { step: 'list_payments', businessId: connection.business_id },
        );
        const rows = Array.isArray(payload.data) ? payload.data : [];
        for (const row of rows) {
          const record = row as Record<string, unknown>;
          const status = record.status;
          if (typeof status === 'string' && status !== 'succeeded' && status !== 'paid') continue;
          if (typeof record.id !== 'string' || record.id.length === 0) continue;
          await this.processWebhookEvent({ type: 'payment.succeeded', account_id: connection.business_id, data: row });
          backfilled += 1;
        }
      } catch (error) {
        logger.error('[whop] reconciliation failed for a connection', error, {
          persona_id: connection.persona_id,
        });
      }
    }
    return { connections: connections.length, backfilled };
  }
}

