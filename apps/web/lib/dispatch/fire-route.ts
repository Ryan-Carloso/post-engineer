import { NextResponse } from 'next/server';
import { readWakeupFire, type WakeupFire } from '@/lib/dispatch/fire-request';
import type { WakeupKind } from '@/lib/dispatch/keys';
import { logger } from '@/lib/logger';

export interface FireAnswer {
  outcome: string;
  retry: boolean;
}

export async function answerWakeupFire(
  request: Request,
  kind: WakeupKind,
  label: string,
  handle: (fire: WakeupFire) => Promise<FireAnswer>,
): Promise<Response> {
  const read = await readWakeupFire(request, kind);
  if (!read.ok) return NextResponse.json({ error: read.error }, { status: read.status });
  const { fire } = read;
  try {
    const { outcome, retry } = await handle(fire);
    if (retry) logger.warn(`[${label}] wake-up work failed; the Worker retries it`, { key: fire.key, outcome });
    return NextResponse.json({ outcome }, { status: retry ? 500 : 200 });
  } catch (error) {
    logger.error(`[${label}] wake-up could not be handled; the Worker retries it`, error, { key: fire.key });
    return NextResponse.json({ error: `${label} wake-up failed` }, { status: 500 });
  }
}
