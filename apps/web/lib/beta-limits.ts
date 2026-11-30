export const BETA_SEATS = 30;

/** Monthly cap for beta accounts. Null until the number is chosen: the UI shows x and publishing is not blocked for volume. */
export function betaMonthlyPostLimit(): number | null {
  return null;
}

export function betaMonthlyPostLimitLabel(limit: number | null = betaMonthlyPostLimit()): string {
  return limit === null ? 'x' : String(limit);
}

export function nextUtcMonthStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
}
