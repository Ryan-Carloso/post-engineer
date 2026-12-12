import { z } from 'zod';
import { readWakeupConfig } from '@/lib/dispatch/config';
import { parseWakeupKey, type ParsedWakeupKey, type WakeupKind } from '@/lib/dispatch/keys';
import { verifyWakeupSignature } from '@/lib/dispatch/signature';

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
  | { ok: false; status: 400 | 401; error: string };

export async function readWakeupFire(
  request: Request,
  expectedKind: WakeupKind,
  options: { secret?: string; now?: Date } = {},
): Promise<WakeupFireRead> {
  const rawBody = await request.text();
  const secret = options.secret ?? readWakeupConfig().signingSecret;
  const check = verifyWakeupSignature({
    secret,
    timestamp: request.headers.get('x-wakeup-timestamp'),
    signature: request.headers.get('x-wakeup-signature'),
    rawBody,
    now: options.now ?? new Date(),
  });
  if (!check.ok)
    return {
      ok: false,
      status: 401,
      error: `wake-up signature ${check.reason}`,
    };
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
