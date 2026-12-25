import { sumDecimalStrings } from './whop-core';
import type { WhopLedgerRow } from './whop-store';
import { WhopServiceError } from './whop-errors';

export interface VariantInput {
  title?: string;
  currency: string;
  initialPrice: string;
  renewalPrice?: string;
  billingPeriodDays?: number;
  trialPeriodDays?: number;
}

export function validateVariantInput(variant: VariantInput): void {
  if (!/^[a-z]{3}$/.test(variant.currency)) {
    throw new WhopServiceError('VALIDATION_FAILED', 'currency must be a three-letter code.', 400);
  }
  for (const price of [variant.initialPrice, variant.renewalPrice]) {
    if (price === undefined) continue;
    if (!/^\d+(?:\.\d{1,2})?$/.test(price)) {
      throw new WhopServiceError('VALIDATION_FAILED', 'price must be a decimal string.', 400);
    }
    const value = Number(price);
    if (value !== 0 && value < 1) {
      throw new WhopServiceError('VALIDATION_FAILED', 'paid price must be at least 1.00 in its currency.', 400);
    }
  }
  if (variant.billingPeriodDays !== undefined && (variant.billingPeriodDays < 1 || variant.billingPeriodDays > 1095)) {
    throw new WhopServiceError('VALIDATION_FAILED', 'billingPeriodDays must be between 1 and 1095.', 400);
  }
  if (variant.renewalPrice !== undefined && variant.billingPeriodDays === undefined) {
    throw new WhopServiceError('VALIDATION_FAILED', 'billingPeriodDays is required for renewal pricing.', 400);
  }
  if (variant.trialPeriodDays !== undefined && (variant.trialPeriodDays < 0 || variant.trialPeriodDays > 365)) {
    throw new WhopServiceError('VALIDATION_FAILED', 'trialPeriodDays must be between 0 and 365.', 400);
  }
}


export function summarizeSales(rows: WhopLedgerRow[], days: number) {
  const credited = rows.filter((row) => row.credited);
  const currencies = [...new Set(credited.map((row) => row.currency))];
  const byCurrency = currencies.map((currency) => {
    const inCurrency = credited.filter((row) => row.currency === currency);
    return {
      currency,
      gross: sumDecimalStrings(inCurrency.map((row) => row.amount)),
      newSales: inCurrency.filter((row) => row.kind === 'new_sale').length,
      renewals: inCurrency.filter((row) => row.kind === 'renewal').length,
      trials: inCurrency.filter((row) => row.kind === 'trial_started').length,
    };
  });
  const posts = [...new Set(credited.map((row) => row.post_id).filter((value): value is string => value !== null))];
  return {
    label: 'gross before Whop fees and taxes',
    days,
    asOf: new Date().toISOString(),
    byCurrency,
    byPost: posts.map((postId) => ({
      postId,
      byCurrency: currencies.map((currency) => ({
        currency,
        gross: sumDecimalStrings(
          credited.filter((row) => row.post_id === postId && row.currency === currency).map((row) => row.amount),
        ),
        newSales: credited.filter((row) => row.post_id === postId && row.currency === currency && row.kind === 'new_sale')
          .length,
      })),
    })),
    byBusiness: [...new Set(credited.map((row) => row.business_id).filter((value): value is string => value !== null))].map(
      (businessId) => ({
        businessId,
        byCurrency: currencies.map((currency) => ({
          currency,
          gross: sumDecimalStrings(
            credited.filter((row) => row.business_id === businessId && row.currency === currency).map((row) => row.amount),
          ),
        })),
      }),
    ),
  };
}

export function validateCreateProductInput(title: string, variants: VariantInput[]): void {
  if (title.trim().length === 0 || title.length > 80) {
    throw new WhopServiceError('VALIDATION_FAILED', 'title must be 1 to 80 characters.', 400);
  }
  if (variants.length === 0 || variants.length > 10) {
    throw new WhopServiceError('VALIDATION_FAILED', 'variants must contain 1 to 10 pricing variants.', 400);
  }
  for (const variant of variants) validateVariantInput(variant);
}

export function variantRequestBody(
  businessId: string,
  productId: string,
  personaId: string,
  variant: VariantInput,
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    account_id: businessId,
    product_id: productId,
    currency: variant.currency,
    billing_type: variant.renewalPrice === undefined ? 'one_time' : 'renewal',
    initial_price: Number(variant.initialPrice),
    visibility: 'visible',
    metadata: { persona_id: personaId },
  };
  if (variant.title !== undefined) body.title = variant.title;
  if (variant.renewalPrice !== undefined) body.renewal_price = Number(variant.renewalPrice);
  if (variant.billingPeriodDays !== undefined) body.billing_period = variant.billingPeriodDays;
  if (variant.trialPeriodDays !== undefined) body.trial_period_days = variant.trialPeriodDays;
  return body;
}
