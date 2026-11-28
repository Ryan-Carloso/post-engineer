export const BETA_SEATS = 30;

export const BETA_MONTHLY_POST_LIMIT = 200;

export function nextUtcMonthStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
}
