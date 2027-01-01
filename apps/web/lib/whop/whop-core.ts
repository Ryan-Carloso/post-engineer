import crypto from 'crypto';

export const WHOP_API_VERSION_DATE = '2026-12-23';
export const WHOP_API_BASE = 'https://api.whop.com/api/v1';
export const WHOP_OAUTH_SCOPES = [
  'openid',
  'access_pass:basic:read',
  'access_pass:create',
  'plan:basic:read',
  'plan:create',
  'checkout_configuration:create',
  'checkout_configuration:basic:read',
  'payment:basic:read',
  'member:basic:read',
  'payment:dispute:read',
  'company:basic:read',
] as const;

export const WHOP_CONNECTION_STATUSES = ['connected', 'needs_reconnect'] as const;
export const WHOP_CREATION_INTENT_STATUSES = ['started', 'product_created', 'completed'] as const;
export const WHOP_LEDGER_KINDS = [
  'new_sale',
  'renewal',
  'adjustment',
  'trial_started',
  'refund',
  'dispute',
  'dispute_fee',
  'uncredited',
  'pending_payment',
  'failed_payment',
] as const;

export type WhopLedgerKind =
  | 'new_sale'
  | 'renewal'
  | 'adjustment'
  | 'trial_started'
  | 'refund'
  | 'dispute'
  | 'dispute_fee'
  | 'uncredited'
  | 'pending_payment'
  | 'failed_payment';

function parseDecimalToScaled(value: string): bigint {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value.trim());
  if (match === null) throw new Error('Invalid decimal amount');
  const fraction = (match[3] === undefined ? '' : match[3]).padEnd(4, '0').slice(0, 4);
  const scaled = BigInt(match[2]) * 10000n + BigInt(fraction === '' ? '0' : fraction);
  return match[1] === '-' ? -scaled : scaled;
}

function formatScaledDecimal(scaled: bigint): string {
  const negative = scaled < 0n;
  const absolute = negative ? -scaled : scaled;
  const whole = absolute / 10000n;
  let fraction = (absolute % 10000n).toString().padStart(4, '0');
  while (fraction.endsWith('0')) fraction = fraction.slice(0, -1);
  const body = fraction === '' ? `${whole}.00` : `${whole}.${fraction.padEnd(2, '0')}`;
  return negative && scaled !== 0n ? `-${body}` : body;
}

export function sumDecimalStrings(values: readonly string[]): string {
  return formatScaledDecimal(values.reduce((total, value) => total + parseDecimalToScaled(value), 0n));
}

export function negateDecimalString(value: string): string {
  return formatScaledDecimal(-parseDecimalToScaled(value));
}

export function moneyAmount(value: unknown): string | null {
  if (typeof value === 'string' && /^-?\d+(?:\.\d+)?$/.test(value)) return formatScaledDecimal(parseDecimalToScaled(value));
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const amount = (value as Record<string, unknown>).amount;
    if (typeof amount === 'string' && /^-?\d+(?:\.\d+)?$/.test(amount)) {
      return formatScaledDecimal(parseDecimalToScaled(amount));
    }
  }
  return null;
}

function moneyCurrency(value: unknown, fallback: string): string {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const currency = (value as Record<string, unknown>).currency;
    if (typeof currency === 'string' && currency.length === 3) return currency.toLowerCase();
  }
  return fallback.toLowerCase();
}

export function classifyBillingReason(billingReason: string | null): WhopLedgerKind {
  if (billingReason === 'subscription_create' || billingReason === 'one_time') return 'new_sale';
  if (billingReason === 'subscription_cycle') return 'renewal';
  if (billingReason === 'subscription_update' || billingReason === 'add_on' || billingReason === 'variant_change') {
    return 'adjustment';
  }
  return 'uncredited';
}

export function whopAccountName(account: Record<string, unknown>): string | null {
  if (typeof account.title === 'string') return account.title;
  return typeof account.name === 'string' ? account.name : null;
}

export function refundLedgerAmount(status: string, amount: string | null): string {
  return status === 'succeeded' && amount !== null ? negateDecimalString(amount) : '0.00';
}

const DISPUTE_RETURNED = new Set(['won', 'warning_closed']);
const DISPUTE_CLOSED = new Set([...DISPUTE_RETURNED, 'lost', 'prevented']);
const DISPUTE_OPEN = new Set(['needs_response', 'under_review', 'generating_response']);

export interface DisputeLedgerEntry {
  kind: string;
  status: string | null;
  amount: string;
}

function disputeNetEffect(status: string, amount: string | null): string | null {
  if (DISPUTE_RETURNED.has(status)) return '0.00';
  if (amount === null) return null;
  const held = DISPUTE_CLOSED.has(status) || DISPUTE_OPEN.has(status) || status.startsWith('warning_');
  return held ? negateDecimalString(amount) : null;
}

export function disputeLedgerAmount(
  status: string,
  amount: string | null,
  recorded: readonly DisputeLedgerEntry[],
): string {
  const entries = recorded.filter((entry) => entry.kind === 'dispute');
  const alreadyClosed = entries.some((entry) => entry.status !== null && DISPUTE_CLOSED.has(entry.status));
  const target = disputeNetEffect(status, amount);
  if (target === null || (alreadyClosed && !DISPUTE_CLOSED.has(status))) return '0.00';
  return sumDecimalStrings([target, ...entries.map((entry) => negateDecimalString(entry.amount))]);
}

export function whopWebhookIsRecent(timestamp: string, nowSeconds: number): boolean {
  if (!/^\d+$/.test(timestamp)) return false;
  const sentAt = Number(timestamp);
  return Number.isInteger(sentAt) && Math.abs(nowSeconds - sentAt) <= 300;
}

export function verifyWhopWebhookSignature(input: {
  secret: string;
  webhookId: string;
  timestamp: string;
  signatureHeader: string;
  rawBody: string;
  nowSeconds: number;
}): boolean {
  if (!whopWebhookIsRecent(input.timestamp, input.nowSeconds)) return false;
  const expected = crypto
    .createHmac('sha256', input.secret)
    .update(`${input.webhookId}.${input.timestamp}.${input.rawBody}`)
    .digest();
  return input.signatureHeader.split(' ').some((entry) => {
    const [version, signature] = entry.split(',');
    if (version !== 'v1' || signature === undefined) return false;
    const received = Buffer.from(signature, 'base64');
    return received.length === expected.length && crypto.timingSafeEqual(received, expected);
  });
}

export interface WhopEventData {
  eventType: string;
  businessId: string | null;
  paymentId: string | null;
  membershipId: string | null;
  checkoutConfigurationId: string | null;
  variantId: string | null;
  billingReason: string | null;
  status: string | null;
  amount: string | null;
  currency: string;
  refundId: string | null;
  disputeId: string | null;
  disputeFee: string | null;
  disputeFeeCharged: boolean;
  metadataPersonaId: string | null;
  metadataPostId: string | null;
}

function recordOf(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function stringOf(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

export function extractWhopEvent(payload: unknown): WhopEventData {
  const envelope = recordOf(payload);
  const data = recordOf(envelope.data);
  const eventType = stringOf(envelope.type) ?? stringOf(envelope.event_type) ?? stringOf(envelope.event) ?? 'unknown';
  const businessId =
    stringOf(envelope.account_id) ?? stringOf(envelope.company_id) ?? stringOf(data.account_id) ?? stringOf(data.company_id);
  const metadata = recordOf(data.metadata);
  const isRefund = eventType.startsWith('refund.');
  const isDispute = eventType.startsWith('dispute.');
  const total = data.total ?? data.amount;
  let amount: string | null;
  if (isDispute && typeof data.amount === 'number' && Number.isFinite(data.amount)) {
    amount = moneyAmount({ amount: data.amount.toFixed(4) });
  } else if (isDispute) {
    amount = moneyAmount(data.amount);
  } else {
    amount = moneyAmount(total);
  }
  const fee = moneyAmount(data.fee);
  return {
    eventType,
    businessId,
    paymentId: isRefund || isDispute ? stringOf(data.payment_id) : stringOf(data.id),
    membershipId: stringOf(data.membership_id) ?? (eventType.startsWith('membership.') ? stringOf(data.id) : null),
    checkoutConfigurationId: stringOf(data.checkout_configuration_id),
    variantId: stringOf(data.variant_id) ?? stringOf(data.plan_id),
    billingReason: stringOf(data.billing_reason),
    status: stringOf(data.status),
    amount,
    currency: moneyCurrency(total, stringOf(data.currency) ?? 'usd'),
    refundId: isRefund ? stringOf(data.id) : null,
    disputeId: isDispute ? stringOf(data.id) : null,
    disputeFee: fee,
    disputeFeeCharged: data.fee_charged === true,
    metadataPersonaId: stringOf(metadata.persona_id),
    metadataPostId: stringOf(metadata.post_id),
  };
}

export function pkceChallenge(verifier: string): string {
  return crypto.createHash('sha256').update(verifier).digest('base64url');
}

export function slugifyProductTitle(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '-').replace(/-{2,}/g, '-')
    .replace(/^-/, '').replace(/-$/, '')
    .slice(0, 80);
  return slug === '' ? 'product' : slug;
}
