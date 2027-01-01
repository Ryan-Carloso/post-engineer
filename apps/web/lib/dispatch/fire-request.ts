import { z } from 'zod';
import { readWakeupConfig } from '@/lib/dispatch/config';
import { parseWakeupKey, type ParsedWakeupKey, type WakeupKind } from '@/lib/dispatch/keys';
import { checkWakeupHeaders, verifyWakeupSignature } from '@/lib/dispatch/signature';
import { readBoundedText } from '@/lib/oauth/dcr-limits';
import { bodyTooLargeMessage } from '@/lib/request-body';

const FIRE_BODY_MAX_BYTES = 4096;

const FireBodySchema = z.object({
  key: z.string().min(1).max(200),
  at: z.number().int().nonnegative(),
  version: z.number().int().nonnegative(),
});

export interface WakeupFire {
  key: string;
  target: ParsedWakeupKey;
  at: Date;
  version: number;
}

export type WakeupFireRead =
  | { ok: true; fire: WakeupFire }
  | { ok: false; status: 400 | 401 | 413; error: string };

function unsigned(reason: string): WakeupFireRead {
  return { ok: false, status: 401, error: `wake-up signature ${reason}` };
}

export async function readWakeupFire(
  request: Request,
  expectedKind: WakeupKind,
  options: { secret?: string; now?: Date } = {},
): Promise<WakeupFireRead> {
  const headers = {
    timestamp: request.headers.get('x-wakeup-timestamp'),
    signature: request.headers.get('x-wakeup-signature'),
    now: options.now ?? new Date(),
  };
  const early = checkWakeupHeaders(headers);
  if (!early.ok) return unsigned(early.reason);
  const body = await readBoundedText(request, FIRE_BODY_MAX_BYTES);
  if (!body.ok) return { ok: false, status: 413, error: bodyTooLargeMessage(FIRE_BODY_MAX_BYTES) };
  const rawBody = body.text;
  const secret = options.secret ?? readWakeupConfig().signingSecret;
  const check = verifyWakeupSignature({ ...headers, secret, rawBody });
  if (!check.ok) return unsigned(check.reason);
  let json: unknown;
  try {
    json = JSON.parse(rawBody);
  } catch {
    return { ok: false, status: 400, error: 'wake-up body is not JSON' };
  }
  const parsed = FireBodySchema.safeParse(json);
  if (!parsed.success) return { ok: false, status: 400, error: 'wake-up body is invalid' };
  const target = parseWakeupKey(parsed.data.key);
  if (target === null || target.kind !== expectedKind) {
    return {
      ok: false,
      status: 400,
      error: `wake-up key is not a ${expectedKind} key`,
    };
  }
  return {
    ok: true,
    fire: {
      key: parsed.data.key,
      target,
      at: new Date(parsed.data.at),
      version: parsed.data.version,
    },
  };
}
