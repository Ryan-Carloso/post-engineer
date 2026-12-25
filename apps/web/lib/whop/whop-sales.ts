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
  if (variant.renewalPrice !== undefined) {
    if (variant.billingPeriodDays === undefined || variant.billingPeriodDays < 1 || variant.billingPeriodDays > 1095) {
      throw new WhopServiceError('VALIDATION_FAILED', 'billingPeriodDays is required for renewal pricing.', 400);
    }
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
