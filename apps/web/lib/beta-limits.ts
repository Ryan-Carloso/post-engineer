export const BETA_SEATS = 30;

export function betaMonthlyPostLimit(): number | null {
  return null;
}

export function betaMonthlyPostLimitLabel(limit: number | null = betaMonthlyPostLimit()): string {
  return limit === null ? 'x' : String(limit);
}

export function nextUtcMonthStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
}
