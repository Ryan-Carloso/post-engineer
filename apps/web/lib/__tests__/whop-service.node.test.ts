import { describe, expect, it } from 'vitest';
import { summarizeSales, validateVariantInput, WhopService } from '@/lib/whop/whop-service';
import type { WhopLedgerRow, WhopStore } from '@/lib/whop/whop-store';

function fakeStore(overrides: Record<string, unknown>): WhopStore {
  return overrides as unknown as WhopStore;
}

describe('whop variant validation', () => {
  it('rejects paid prices below 1.00 and accepts free', () => {
    expect(() => validateVariantInput({ currency: 'usd', initialPrice: '0.50' })).toThrow();
    expect(() => validateVariantInput({ currency: 'usd', initialPrice: '0' })).not.toThrow();
    expect(() =>
      validateVariantInput({ currency: 'usd', initialPrice: '9.00', renewalPrice: '9.00' }),
    ).toThrow();
    expect(() =>
      validateVariantInput({
        currency: 'usd',
        initialPrice: '9.00',
        renewalPrice: '9.00',
        billingPeriodDays: 30,
        trialPeriodDays: 7,
      }),
    ).not.toThrow();
  });
});

describe('whop sales summary', () => {
  it('groups gross per currency and post without float', () => {
    const rows = [
      { credited: true, currency: 'usd', amount: '9.00', kind: 'new_sale', post_id: 'p1', business_id: 'biz_1' },
      { credited: true, currency: 'usd', amount: '-9.00', kind: 'refund', post_id: 'p1', business_id: 'biz_1' },
      { credited: true, currency: 'eur', amount: '15.00', kind: 'dispute', post_id: 'p1', business_id: 'biz_1' },
      { credited: false, currency: 'usd', amount: '99.00', kind: 'uncredited', post_id: null, business_id: 'biz_1' },
    ] as unknown as WhopLedgerRow[];
    const summary = summarizeSales(rows, 30);
    expect(summary.label).toBe('gross before Whop fees and taxes');
    expect(summary.byCurrency).toContainEqual({ currency: 'usd', gross: '0.00', newSales: 1, renewals: 0, trials: 0 });
    expect(summary.byPost[0].postId).toBe('p1');
  });
});

describe('whop webhook attribution', () => {
  it('credits a succeeded payment through the local link snapshot', async () => {
    const inserted: Record<string, unknown>[] = [];
    const service = new WhopService(
      fakeStore({
        linkForCheckout: async () => ({
          owner_id: 'owner-1',
          persona_id: 'persona-1',
          post_id: 'post-1',
          business_id: 'biz_1',
        }),
        connectionForPersona: async () => ({ business_id: 'biz_1' }),
        insertLedger: async (row: Record<string, unknown>) => {
          inserted.push(row);
          return true;
        },
        applyPendingAdjustments: async () => undefined,
      }),
    );
    await service.processWebhookEvent({
      type: 'payment.succeeded',
      account_id: 'biz_1',
      data: {
        id: 'pay_1',
        membership_id: 'mem_1',
        checkout_configuration_id: 'ch_1',
        billing_reason: 'subscription_create',
        total: { amount: '9.00', currency: 'usd' },
        metadata: { persona_id: 'attacker', post_id: 'other-post' },
        buyer_email: 'buyer@example.com',
      },
    });
    expect(inserted[0]).toMatchObject({
      owner_id: 'owner-1',
      persona_id: 'persona-1',
      post_id: 'post-1',
      kind: 'new_sale',
      amount: '9.00',
      credited: true,
    });
    expect(JSON.stringify(inserted)).not.toContain('buyer@example.com');
  });

  it('stores mismatched business events uncredited and ignores test events', async () => {
    const inserted: Record<string, unknown>[] = [];
    const service = new WhopService(
      fakeStore({
        linkForCheckout: async () => ({
          owner_id: 'owner-1',
          persona_id: 'persona-1',
          post_id: 'post-1',
          business_id: 'biz_1',
        }),
        ledgerForMembership: async () => null,
        insertLedger: async (row: Record<string, unknown>) => {
          inserted.push(row);
          return true;
        },
      }),
    );
    await service.processWebhookEvent({ type: 'payment.succeeded', data: { id: 'pay_test' } });
    expect(inserted).toHaveLength(0);
    await service.processWebhookEvent({
      type: 'payment.succeeded',
      account_id: 'biz_other',
      data: {
        id: 'pay_2',
        checkout_configuration_id: 'ch_1',
        billing_reason: 'one_time',
        total: { amount: '9.00', currency: 'usd' },
      },
    });
    expect(inserted[0]).toMatchObject({ kind: 'uncredited', credited: false, persona_id: null });
  });

  it('records pending refund adjustments before the payment lands', async () => {
    const inserted: Record<string, unknown>[] = [];
    const service = new WhopService(
      fakeStore({
        ledgerForPayment: async () => null,
        insertLedger: async (row: Record<string, unknown>) => {
          inserted.push(row);
          return true;
        },
      }),
    );
    await service.processWebhookEvent({
      type: 'refund.updated',
      account_id: 'biz_1',
      data: {
        id: 'rf_1',
        payment_id: 'pay_1',
        status: 'succeeded',
        amount: { amount: '9.00', currency: 'usd' },
      },
    });
    expect(inserted[0]).toMatchObject({ kind: 'refund', amount: '-9.00', pending_adjustment: true, credited: false });
  });
});
