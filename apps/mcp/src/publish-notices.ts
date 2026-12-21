import { sanitizeEngineError } from './errors.js';

const ACCOUNT_ACTION_CODES = new Set([
  'email_not_verified',
  'token_expired',
  'token_missing',
  'disconnected',
  'publish_unknown',
  'account_suspended',
  'insufficient_scopes',
  'invalid_site_url',
]);

type ProviderFailureRow = { notice?: unknown; code?: unknown; detail?: unknown; requiresUser?: unknown };

function failureLine(row: ProviderFailureRow): string | null {
  if (row.requiresUser === true && typeof row.code === 'string' && ACCOUNT_ACTION_CODES.has(row.code)) return null;
  if (typeof row.notice !== 'string' || row.notice.length === 0) return null;
  const codePart = typeof row.code === 'string' && row.code.length > 0 ? ` [code=${row.code}]` : '';
  const detailPart =
    typeof row.detail === 'string' && row.detail.length > 0 ? ` Detail: ${sanitizeEngineError(row.detail)}` : '';
  return `${row.notice}${codePart}${detailPart}`;
}

export function failureSummary(providerFailures: unknown[]): string {
  const lines: string[] = [];
  for (const item of providerFailures) {
    if (typeof item !== 'object' || item === null) continue;
    const line = failureLine(item as ProviderFailureRow);
    if (line !== null) lines.push(line);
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
