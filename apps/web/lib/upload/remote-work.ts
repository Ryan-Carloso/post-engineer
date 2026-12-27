import { z } from 'zod';
import { accountFailure } from '@/lib/upload/account-error';

const REMOTE_CHECK_DELAYS_SECONDS = [15, 30, 60, 120, 240, 480] as const;
const REMOTE_CHECK_STEADY_SECONDS = 15 * 60;
const REMOTE_CHECK_MAX_CHECKS = 10;
const REMOTE_CHECK_MAX_MS = 30 * 60 * 1000;
const REMOTE_FIRST_POLL_MS = 15_000;
const REMOTE_FIRST_POLL_INTERVAL_MS = 3_000;
export const PUBLISH_PROCESSING_CODE = 'publish_processing';

const isoDateTime = z.string().refine((value) => !Number.isNaN(Date.parse(value)));

const pendingRemoteSchema = z.object({
  id: z.string().min(1).max(500),
  checks: z.number().int().min(0),
  firstCheckAt: isoDateTime,
  stage: z.enum(['finishing', 'reconciling']).optional(),
  publishAttemptedAt: isoDateTime.optional(),
  lastPublishAttemptedAt: isoDateTime.optional(),
  captionHash: z.string().min(1).max(128).optional(),
  nextCheckAt: isoDateTime.optional(),
});

export type PendingRemote = z.infer<typeof pendingRemoteSchema>;

export function parsePendingRemote(value: unknown): PendingRemote | null {
  const parsed = pendingRemoteSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function nextRemoteCheckSeconds(checks: number): number {
  return REMOTE_CHECK_DELAYS_SECONDS[Math.max(checks, 1) - 1] ?? REMOTE_CHECK_STEADY_SECONDS;
}

export function nextRemoteCheckAt(remote: PendingRemote, now: Date): Date {
  if (remote.nextCheckAt !== undefined) {
    const scheduled = Date.parse(remote.nextCheckAt);
    if (!Number.isNaN(scheduled) && scheduled > now.getTime()) return new Date(scheduled);
  }
  return new Date(now.getTime() + nextRemoteCheckSeconds(remote.checks) * 1000);
}

function remoteCapReached(remote: PendingRemote, now: Date): boolean {
  if (remote.checks >= REMOTE_CHECK_MAX_CHECKS) return true;
  return now.getTime() - Date.parse(remote.firstCheckAt) >= REMOTE_CHECK_MAX_MS;
}

export class RemotePendingError extends Error {
  readonly remote: PendingRemote;

  constructor(label: string, remote: PendingRemote, message?: string) {
    super(message ?? `${label} is still processing`);
    this.name = 'RemotePendingError';
    this.remote = remote;
  }
}

export class RemoteUnknownError extends Error {
  readonly remote?: PendingRemote;
  readonly detail?: string;

  constructor(label: string, remote?: PendingRemote, detail?: string) {
    super(
      `${label} may already have been published by an attempt that stopped before recording it. ` +
        'Check the network before posting again.',
    );
    this.name = 'RemoteUnknownError';
    if (remote !== undefined) this.remote = remote;
    if (detail !== undefined) this.detail = detail;
  }
}

interface RemoteCheckFailure {
  detail?: string;
  status?: number;
  retryAfterSeconds?: number;
}

class RemoteTimeoutError extends Error {
  readonly status: number;
  readonly detail?: string;
  readonly retryAfterSeconds?: number;

  constructor(label: string, remote: PendingRemote, lastCheck?: RemoteCheckFailure) {
    super(`${label} was still processing after ${remote.checks} checks`);
    this.name = 'RemoteTimeoutError';
    this.status = lastCheck?.status ?? 504;
    if (lastCheck?.detail !== undefined && lastCheck.detail.trim() !== '') this.detail = lastCheck.detail;
    if (lastCheck?.retryAfterSeconds !== undefined) this.retryAfterSeconds = lastCheck.retryAfterSeconds;
  }
}

type RemoteCheck<D> =
  | ({ state: 'processing' } & RemoteCheckFailure)
  | { state: 'ready'; data: D }
  | { state: 'published' };

export interface RemoteCall {
  signal: AbortSignal;
  resume: PendingRemote | null;
  remember: (remote: PendingRemote) => Promise<void>;
  clock?: () => Date;
  sleep?: (milliseconds: number) => Promise<void>;
}

export interface RemoteSteps<R, D> {
  label: string;
  create: () => Promise<string>;
  check: (id: string) => Promise<RemoteCheck<D>>;
  finish: (id: string, data: D) => Promise<R>;
  recovered?: (id: string) => R;
}

function defaultSleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function finishRemote<R, D>(call: RemoteCall, steps: RemoteSteps<R, D>, remote: PendingRemote, data: D): Promise<R> {
  if (steps.recovered === undefined) await call.remember({ ...remote, stage: 'finishing' });
  return steps.finish(remote.id, data);
}

async function settleCheck<R, D>(
  call: RemoteCall,
  steps: RemoteSteps<R, D>,
  remote: PendingRemote,
  checked: RemoteCheck<D>,
): Promise<R | null> {
  if (checked.state === 'ready') return finishRemote(call, steps, remote, checked.data);
  if (checked.state === 'published') {
    if (steps.recovered === undefined) throw new RemoteUnknownError(steps.label);
    return steps.recovered(remote.id);
  }
  return null;
}

async function resumeRemote<R, D>(call: RemoteCall, steps: RemoteSteps<R, D>, resume: PendingRemote, now: Date): Promise<R> {
  if (resume.stage === 'finishing' && steps.recovered === undefined) throw new RemoteUnknownError(steps.label);
  const remote: PendingRemote = { ...resume, checks: resume.checks + 1 };
  const checked = await steps.check(remote.id);
  const done = await settleCheck(call, steps, remote, checked);
  if (done !== null) return done;
  if (remoteCapReached(remote, now)) {
    throw new RemoteTimeoutError(steps.label, remote, checked.state === 'processing' ? checked : undefined);
  }
  throw new RemotePendingError(steps.label, remote);
}

export async function runRemoteSteps<R, D>(call: RemoteCall, steps: RemoteSteps<R, D>): Promise<R> {
  const clock = call.clock ?? (() => new Date());
  const sleep = call.sleep ?? defaultSleep;
  if (call.resume !== null) return resumeRemote(call, steps, call.resume, clock());
  const id = await steps.create();
  const startedAt = clock();
  const remote: PendingRemote = { id, checks: 1, firstCheckAt: startedAt.toISOString() };
  await call.remember({ id, checks: 0, firstCheckAt: remote.firstCheckAt });
  for (;;) {
    const done = await settleCheck(call, steps, remote, await steps.check(id));
    if (done !== null) return done;
    const left = REMOTE_FIRST_POLL_MS - (clock().getTime() - startedAt.getTime());
    if (left <= 0 || call.signal.aborted) throw new RemotePendingError(steps.label, remote);
    await sleep(Math.min(REMOTE_FIRST_POLL_INTERVAL_MS, left));
  }
}

export interface PendingAccountResult {
  accountId: string;
  success: false;
  error: string;
  errorCode: typeof PUBLISH_PROCESSING_CODE;
  pendingRemote: PendingRemote;
}

export interface PublishCall {
  signal: AbortSignal;
  resumeFor: (accountId: string) => PendingRemote | null;
  remember: (accountId: string, remote: PendingRemote) => Promise<void>;
  clock?: () => Date;
  sleep?: (milliseconds: number) => Promise<void>;
}

export function publishCallOf(value: PublishCall | AbortSignal | undefined): PublishCall | undefined {
  if (value === undefined) return undefined;
  if (value instanceof AbortSignal) {
    return { signal: value, resumeFor: () => null, remember: () => Promise.resolve() };
  }
  return value;
}

export function remoteCallFor(call: PublishCall, accountId: string): RemoteCall {
  return {
    signal: call.signal,
    resume: call.resumeFor(accountId),
    remember: (remote) => call.remember(accountId, remote),
    ...(call.clock === undefined ? {} : { clock: call.clock }),
    ...(call.sleep === undefined ? {} : { sleep: call.sleep }),
  };
}

export interface UnknownAccountResult {
  accountId: string;
  success: false;
  error: string;
  errorCode: 'publish_unknown';
  detail?: string;
  pendingRemote?: PendingRemote;
}

export function remoteAccountResult(
  accountId: string,
  error: unknown,
): PendingAccountResult | UnknownAccountResult | ReturnType<typeof accountFailure> | null {
  if (error instanceof RemotePendingError) {
    return { accountId, success: false, error: error.message, errorCode: PUBLISH_PROCESSING_CODE, pendingRemote: error.remote };
  }
  if (error instanceof RemoteUnknownError) {
    const failure = accountFailure(accountId, error, 'publish_unknown');
    return {
      ...failure,
      errorCode: 'publish_unknown',
      ...(error.detail === undefined ? {} : { detail: error.detail }),
      ...(error.remote === undefined ? {} : { pendingRemote: error.remote }),
    };
  }
  return null;
}
