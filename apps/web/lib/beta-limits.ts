import { BETA_POST_CREDIT } from '@/lib/contracts/post-credit';

export const BETA_SEATS = 30;

export function betaPostCredit(): string | null {
  return BETA_POST_CREDIT;
}

export function betaMonthlyPostLimit(): number | null {
  return 1000;
}

export function betaMonthlyPostLimitLabel(limit: number | null = betaMonthlyPostLimit()): string {
  return limit === null ? 'x' : String(limit);
}

export function nextUtcMonthStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
}
