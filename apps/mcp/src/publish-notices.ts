const ACCOUNT_ACTION_CODES = new Set([
  'email_not_verified',
  'token_expired',
  'token_missing',
  'disconnected',
  'publish_unknown',
]);

export function failureSummary(providerFailures: unknown[]): string {
  const lines: string[] = [];
  for (const item of providerFailures) {
    if (typeof item !== 'object' || item === null) continue;
    const row = item as { notice?: unknown; code?: unknown; requiresUser?: unknown };
    if (row.requiresUser === true && typeof row.code === 'string' && ACCOUNT_ACTION_CODES.has(row.code)) continue;
    if (typeof row.notice === 'string' && row.notice.length > 0) lines.push(row.notice);
  }
  if (lines.length === 0) return '';
  return ` ${lines.join(' ')}`;
}

export function noticeSummary(userNotices: unknown[]): string {
  const lines: string[] = [];
  for (const item of userNotices) {
    if (typeof item !== 'object' || item === null) continue;
    const notice = (item as { notice?: unknown }).notice;
    if (typeof notice === 'string' && notice.length > 0) lines.push(notice);
  }
  if (lines.length === 0) return '';
  return ` ${lines.join(' ')} Only the user can fix this account. Do not retry.`;
}
