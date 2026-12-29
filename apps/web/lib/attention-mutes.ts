export const MUTABLE_ATTENTION_CODES = ['rc_quota', 'upload_limit'] as const;

export type MutableAttentionCode = (typeof MUTABLE_ATTENTION_CODES)[number];

export interface AttentionCause {
  provider: string;
  accountId: string;
  code: MutableAttentionCode;
}

export interface AttentionMute extends AttentionCause {
  accountName: string | null;
}

export function isMutableAttentionCode(code: unknown): code is MutableAttentionCode {
  return MUTABLE_ATTENTION_CODES.some((candidate) => candidate === code);
}

export function attentionCauseKey(cause: { provider: string; accountId: string; code: string }): string {
  return `${cause.provider}:${cause.accountId}:${cause.code}`;
}

export function mutableCauses(
  legs: readonly { provider: string; accountId: string; code: string }[],
): AttentionCause[] {
  return legs.flatMap(({ provider, accountId, code }) =>
    isMutableAttentionCode(code) ? [{ provider, accountId, code }] : [],
  );
}

export function narrowAttentionMutes(value: unknown): AttentionMute[] {
  if (!Array.isArray(value)) return [];
  const mutes: AttentionMute[] = [];
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) continue;
    const record: Record<string, unknown> = { ...entry };
    const { provider, accountId, code, accountName } = record;
    if (typeof provider !== 'string' || typeof accountId !== 'string' || !isMutableAttentionCode(code)) continue;
    mutes.push({ provider, accountId, code, accountName: typeof accountName === 'string' ? accountName : null });
  }
  return mutes;
}
