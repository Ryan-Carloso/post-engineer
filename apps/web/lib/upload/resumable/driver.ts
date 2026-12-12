import type {
  ChunkOutcome,
  ResumableProtocol,
  ResumableStateBase,
  ResumableStep,
  ResumableUpload,
  UploadDeadline,
  UploadFailure,
} from './types';

const UPLOAD_DEADLINE_SAFETY_MS = 5_000;
const ESTIMATE_HEADROOM = 1.25;
const START_TIMEOUT_MS = 30_000;
const CHUNK_TIMEOUT_MS = 120_000;
const RETRY_DELAYS_MS = [0, 2_000, 5_000] as const;
const MAX_RESTARTS = 2;

export interface DriverOptions {
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  chunkTimeoutMs?: number;
}

interface HopClock {
  expired(): boolean;
  fits(estimateMs: number | null): boolean;
  signal(timeoutMs: number): AbortSignal;
}

const freshStates = new WeakSet<object>();
const fatalErrors = new WeakSet<object>();
const attachedStates = new WeakMap<object, unknown>();

export function markFatal<E extends Error>(error: E): E {
  fatalErrors.add(error);
  return error;
}

function attachState<E extends Error>(error: E, state: unknown): E {
  attachedStates.set(error, { ...(state as object) });
  return error;
}

export function attachedUploadState(error: unknown): unknown {
  if (typeof error !== 'object' || error === null) return null;
  return attachedStates.get(error) ?? null;
}

export function classifyHttpStatus(status: number): 'expired' | 'transient' | 'fatal' {
  if (status === 404 || status === 410) return 'expired';
  if (status === 408 || status === 429 || status >= 500) return 'transient';
  return 'fatal';
}

function defaultSleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function combined(external: AbortSignal, timeoutMs: number): AbortSignal {
  return AbortSignal.any([external, AbortSignal.timeout(timeoutMs)]);
}

function hopClock(deadline: UploadDeadline | undefined, now: () => number): HopClock {
  if (deadline === undefined) {
    return { expired: () => false, fits: () => true, signal: (timeoutMs) => AbortSignal.timeout(timeoutMs) };
  }
  if (deadline instanceof Date) {
    const at = deadline.getTime();
    const external = AbortSignal.timeout(Math.max(1, at - now()));
    return {
      expired: () => external.aborted || now() >= at,
      fits: (estimateMs) => now() + (estimateMs ?? 0) * ESTIMATE_HEADROOM + UPLOAD_DEADLINE_SAFETY_MS <= at,
      signal: (timeoutMs) => combined(external, timeoutMs),
    };
  }
  return {
    expired: () => deadline.aborted,
    fits: () => !deadline.aborted,
    signal: (timeoutMs) => combined(deadline, timeoutMs),
  };
}

function pending<S, R>(state: S): ResumableStep<S, R> {
  return { done: false, state: { ...state } };
}

function failWith<S extends ResumableStateBase, R>(protocol: ResumableProtocol<S, R>, failure: UploadFailure): Error {
  return markFatal(protocol.fail(failure));
}

async function restart<S extends ResumableStateBase, R>(
  context: DriveContext<S, R>,
  state: S,
): Promise<S> {
  const { protocol, bytes } = context;
  if (state.restarts >= MAX_RESTARTS) {
    throw failWith(protocol, {
      message: 'the upload session expired again after ' + String(state.restarts) + ' restarts',
      status: undefined,
      retryable: true,
    });
  }
  const next = await protocol.start(bytes, context.clock.signal(START_TIMEOUT_MS));
  return { ...next, restarts: state.restarts + 1 };
}

interface DriveContext<S extends ResumableStateBase, R> {
  protocol: ResumableProtocol<S, R>;
  bytes: Uint8Array;
  clock: HopClock;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  chunkTimeoutMs: number;
}

async function attempt<S extends ResumableStateBase, R>(
  context: DriveContext<S, R>,
  state: S,
  verifying: boolean,
): Promise<ChunkOutcome<S, R> | 'aborted'> {
  const { protocol, bytes, clock } = context;
  try {
    const signal = clock.signal(context.chunkTimeoutMs);
    const outcome = verifying ? await protocol.verify(state, signal) : await protocol.send(state, bytes, signal);
    if (!verifying && outcome.kind === 'progress' && outcome.sentBytes <= 0) return { kind: 'transient', status: null };
    return outcome;
  } catch (error) {
    if (typeof error === 'object' && error !== null && fatalErrors.has(error)) throw error;
    if (clock.expired()) return 'aborted';
    return { kind: 'transient', status: null };
  }
}

function transientFailure(failures: number, status: number | null): UploadFailure {
  const suffix = status === null ? '' : ' (last HTTP ' + String(status) + ')';
  return {
    message: 'the upload did not progress after ' + String(failures) + ' attempts' + suffix,
    status: status ?? undefined,
    retryable: true,
  };
}

interface DriveLoop<S> {
  state: S;
  verifying: boolean;
  failures: number;
  bytesPerMs: number | null;
  sent: number;
}

function hasRoom<S extends ResumableStateBase, R>(context: DriveContext<S, R>, loop: DriveLoop<S>): boolean {
  if (context.clock.expired()) return false;
  if (loop.verifying) return true;
  const estimate = loop.bytesPerMs === null ? null : context.protocol.nextChunkBytes(loop.state) / loop.bytesPerMs;
  return context.clock.fits(estimate);
}

async function applyOutcome<S extends ResumableStateBase, R>(
  context: DriveContext<S, R>,
  loop: DriveLoop<S>,
  outcome: Exclude<ChunkOutcome<S, R>, { kind: 'done' }>,
  elapsedMs: number,
): Promise<void> {
  if (outcome.kind === 'progress') {
    if (!loop.verifying) loop.bytesPerMs = outcome.sentBytes / Math.max(1, elapsedMs);
    loop.state = outcome.state;
    loop.verifying = false;
    if (outcome.sentBytes > 0) {
      loop.failures = 0;
      loop.sent += outcome.sentBytes;
    }
    return;
  }
  if (outcome.kind === 'expired') {
    loop.state = await restart(context, loop.state);
    loop.verifying = false;
    return;
  }
  loop.failures += 1;
  if (loop.failures > RETRY_DELAYS_MS.length) {
    throw attachState(failWith(context.protocol, transientFailure(loop.failures, outcome.status)), loop.state);
  }
  await context.sleep(RETRY_DELAYS_MS[loop.failures - 1]);
  loop.verifying = true;
}

const MAX_STALLED_HOPS = 3;

function park<S extends ResumableStateBase, R>(context: DriveContext<S, R>, loop: DriveLoop<S>): ResumableStep<S, R> {
  const stalls = loop.sent > 0 ? 0 : (loop.state.stalls ?? 0) + 1;
  if (stalls > MAX_STALLED_HOPS) {
    throw failWith(context.protocol, {
      message: 'the upload made no progress in ' + String(stalls) + ' consecutive hops',
      status: undefined,
      retryable: true,
    });
  }
  return pending({ ...loop.state, stalls });
}

async function drive<S extends ResumableStateBase, R>(
  context: DriveContext<S, R>,
  initial: S,
): Promise<ResumableStep<S, R>> {
  const loop: DriveLoop<S> = { state: initial, verifying: !freshStates.has(initial), failures: 0, bytesPerMs: null, sent: 0 };
  for (;;) {
    if (!hasRoom(context, loop)) return park(context, loop);
    const startedAt = context.now();
    const outcome = await attempt(context, loop.state, loop.verifying);
    if (outcome === 'aborted') return park(context, loop);
    if (outcome.kind === 'done') return { done: true, result: outcome.result };
    await applyOutcome(context, loop, outcome, context.now() - startedAt);
  }
}

export function createResumableUpload<S extends ResumableStateBase, R>(
  protocol: ResumableProtocol<S, R>,
  options: DriverOptions = {},
): ResumableUpload<S, R> {
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? defaultSleep;
  const chunkTimeoutMs = options.chunkTimeoutMs ?? CHUNK_TIMEOUT_MS;
  return {
    async start(bytes, deadline) {
      const state = await protocol.start(bytes, hopClock(deadline, now).signal(START_TIMEOUT_MS));
      freshStates.add(state);
      return state;
    },
    async continue(state, bytes, deadline) {
      const clock = hopClock(deadline, now);
      const context: DriveContext<S, R> = { protocol, bytes, clock, now, sleep, chunkTimeoutMs };
      if (bytes.length !== protocol.totalOf(state)) {
        const fresh = await protocol.start(bytes, clock.signal(START_TIMEOUT_MS));
        freshStates.add(fresh);
        return drive(context, fresh);
      }
      return drive(context, state);
    },
  };
}

export async function stepUpload<S, R>(
  upload: ResumableUpload<S, R>,
  state: S | undefined,
  bytes: Uint8Array,
  deadline?: UploadDeadline,
): Promise<ResumableStep<S, R>> {
  if (state !== undefined) return upload.continue(state, bytes, deadline);
  return upload.continue(await upload.start(bytes, deadline), bytes, deadline);
}

export async function uploadToCompletion<S, R>(
  upload: ResumableUpload<S, R>,
  bytes: Uint8Array,
  deadline?: UploadDeadline,
): Promise<R> {
  const step = await stepUpload(upload, undefined, bytes, deadline);
  if (!step.done) throw new Error('upload stopped before it finished without a deadline');
  return step.result;
}
