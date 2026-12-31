import crypto from 'crypto';
import { describe, expect, it } from 'vitest';
import {
  classifyBillingReason,
  disputeLedgerAmount,
  type DisputeLedgerEntry,
  extractWhopEvent,
  moneyAmount,
  refundLedgerAmount,
  whopAccountName,
  sumDecimalStrings,
  verifyWhopWebhookSignature,
} from '@/lib/whop/whop-core';

describe('whop money', () => {
  it('sums exact decimals without float', () => {
    expect(sumDecimalStrings(['0.10', '0.20', '9.00', '-1.005'])).toBe('8.295');
    expect(moneyAmount({ amount: '10.00', currency: 'usd' })).toBe('10.00');
    expect(moneyAmount({ amount: 10 })).toBeNull();
  });
});

describe('whop classification', () => {
  it('classifies billing reasons', () => {
    expect(classifyBillingReason('subscription_create')).toBe('new_sale');
    expect(classifyBillingReason('one_time')).toBe('new_sale');
    expect(classifyBillingReason('subscription_cycle')).toBe('renewal');
    expect(classifyBillingReason('add_on')).toBe('adjustment');
    expect(classifyBillingReason('variant_change')).toBe('adjustment');
    expect(classifyBillingReason('manual')).toBe('uncredited');
    expect(classifyBillingReason('subscription')).toBe('uncredited');
    expect(classifyBillingReason(null)).toBe('uncredited');
  });

  it('applies refund and dispute sign rules', () => {
    expect(refundLedgerAmount('succeeded', '9.00')).toBe('-9.00');
    expect(refundLedgerAmount('pending', '9.00')).toBe('0.00');
    expect(refundLedgerAmount('failed', '9.00')).toBe('0.00');
    expect(refundLedgerAmount('succeeded', null)).toBe('0.00');
  });

  it.each([
    [['needs_response', 'under_review', 'lost'], ['-9.00', '0.00', '0.00']],
    [['needs_response', 'under_review', 'won'], ['-9.00', '0.00', '9.00']],
    [['warning_needs_response', 'warning_closed'], ['-9.00', '9.00']],
    [['prevented'], ['-9.00']],
    [['won'], ['0.00']],
    [['needs_response', 'won', 'under_review'], ['-9.00', '9.00', '0.00']],
    [['needs_response', 'something_new'], ['-9.00', '0.00']],
  ])('counts a dispute once through %j', (statuses, amounts) => {
    const recorded: DisputeLedgerEntry[] = [{ kind: 'dispute_fee', status: 'needs_response', amount: '-15.00' }];
    for (const status of statuses) {
      recorded.push({ kind: 'dispute', status, amount: disputeLedgerAmount(status, '9.00', recorded) });
    }
    expect(recorded.slice(1).map((entry) => entry.amount)).toEqual(amounts);
  });

  it('adds nothing for a dispute event without an amount', () => {
    const recorded = [{ kind: 'dispute', status: 'needs_response', amount: '-9.00' }];
    expect(disputeLedgerAmount('under_review', null, recorded)).toBe('0.00');
    expect(disputeLedgerAmount('won', null, recorded)).toBe('9.00');
  });
});

describe('whop webhook extraction', () => {
  it('extracts allowlisted fields and drops buyer PII', () => {
    const event = extractWhopEvent({
      type: 'payment.succeeded',
      account_id: 'biz_1',
      data: {
        id: 'pay_1',
        membership_id: 'mem_1',
        checkout_configuration_id: 'ch_1',
        variant_id: 'plan_1',
        billing_reason: 'subscription_create',
        total: { amount: '9.00', currency: 'usd' },
        metadata: { persona_id: 'persona-1', post_id: 'post-1' },
        buyer_email: 'buyer@example.com',
        billing_address: { city: 'Lisbon' },
      },
    });
    expect(event).toMatchObject({
      eventType: 'payment.succeeded',
      businessId: 'biz_1',
      paymentId: 'pay_1',
      amount: '9.00',
      metadataPostId: 'post-1',
    });
    expect(JSON.stringify(event)).not.toContain('buyer@example.com');
    expect(JSON.stringify(event)).not.toContain('Lisbon');
  });

  it('reads dispute whole units in its own currency', () => {
    const event = extractWhopEvent({
      type: 'dispute.created',
      account_id: 'biz_1',
      data: {
        id: 'dspt_1',
        payment_id: 'pay_1',
        amount: 15,
        currency: 'eur',
        status: 'needs_response',
        fee: { amount: '15.00', currency: 'eur' },
        fee_charged: true,
      },
    });
    expect(event.amount).toBe('15.00');
    expect(event.currency).toBe('eur');
    expect(event.disputeFee).toBe('15.00');
    expect(event.disputeFeeCharged).toBe(true);
  });
});

describe('whop webhook signature', () => {
  it('verifies standard webhooks HMAC on the raw body', () => {
    const secret = 'ws_testsecret';
    const rawBody = '{"type":"payment.succeeded"}';
    const timestamp = '1786381404';
    const signature = crypto
      .createHmac('sha256', secret)
      .update(`msg_1.${timestamp}.${rawBody}`)
      .digest('base64');
    expect(
      verifyWhopWebhookSignature({
        secret,
        webhookId: 'msg_1',
        timestamp,
        signatureHeader: `v1,${signature}`,
        rawBody,
        nowSeconds: 1786381404,
      }),
    ).toBe(true);
    expect(
      verifyWhopWebhookSignature({
        secret,
        webhookId: 'msg_1',
        timestamp,
        signatureHeader: `v1,${signature}`,
        rawBody: `${rawBody} `,
        nowSeconds: 1786381404,
      }),
    ).toBe(false);
    expect(
      verifyWhopWebhookSignature({
        secret,
        webhookId: 'msg_1',
        timestamp,
        signatureHeader: `v1,${signature}`,
        rawBody,
        nowSeconds: 1786381404 + 301,
      }),
    ).toBe(false);
  });
});

describe('whop core edges', () => {
  it('slugifies, negates and rejects invalid decimals', async () => {
    const core = await import('@/lib/whop/whop-core');
    expect(core.slugifyProductTitle('CheckTheFilings Alerts! 2026')).toBe('checkthefilings-alerts-2026');
    expect(core.negateDecimalString('9.00')).toBe('-9.00');
    expect(core.negateDecimalString('-9.00')).toBe('9.00');
    expect(() => core.sumDecimalStrings(['not-a-number'])).toThrow();
    expect(core.pkceChallenge('verifier')).toHaveLength(43);
  });

  it('extracts legacy company_id envelope and dispute whole units', async () => {
    const core = await import('@/lib/whop/whop-core');
    const event = core.extractWhopEvent({
      event_type: 'dispute.updated',
      company_id: 'biz_legacy',
      data: { id: 'dp_1', payment_id: 'pay_1', status: 'lost', amount: 9, currency: 'eur' },
    });
    expect(event.businessId).toBe('biz_legacy');
    expect(event.amount).toBe('9.00');
    expect(event.currency).toBe('eur');
    const empty = core.extractWhopEvent(null);
    expect(empty.businessId).toBeNull();
    expect(empty.eventType).toBe('unknown');
  });

  it('rejects stale webhook timestamps', async () => {
    const core = await import('@/lib/whop/whop-core');
    const crypto = await import('node:crypto');
    const body = '{}';
    const timestamp = '1000000000';
    const digest = crypto.createHmac('sha256', 'ws_test').update('wh_1.' + timestamp + '.' + body).digest('base64');
    const signature = 'v1,' + digest;
    expect(
      core.verifyWhopWebhookSignature({
        secret: 'ws_test',
        webhookId: 'wh_1',
        timestamp,
        signatureHeader: signature,
        rawBody: body,
        nowSeconds: 1_000_100_000,
      }),
    ).toBe(false);
  });
});

describe('whopAccountName', () => {
  it('prefers the title, then the name', () => {
    expect(whopAccountName({ title: 'Shop', name: 'shop-1' })).toBe('Shop');
    expect(whopAccountName({ name: 'shop-1' })).toBe('shop-1');
    expect(whopAccountName({})).toBeNull();
  });
});
