import { jsonResponse, parseCancelCommand, parseScheduleCommand } from './commands';
import type { CancelCommand, ScheduleCommand } from './commands';
import type { DurableObjectState, WakeupEnv } from './cloudflare-types';
import { targetUrlFor } from './keys';
import { describeError, logError, logInfo } from './log';
import { DELIVERY_TIMEOUT_MS, MAX_RETRY_ATTEMPTS, RETRY_BACKOFF_MS, classifyStatus } from './schedule';
import type { DeliveryOutcome } from './schedule';
import { signWakeup } from './signing';

export const RECORD_STORAGE_KEY = 'wakeup';

export interface ScheduledWakeup {
  key: string;
  at: number;
  version: number;
  attempt: number;
  seq: number;
}

interface CancelledWakeup {
  cancelledVersion: number;
  seq: number;
}

type StoredWakeup = ScheduledWakeup | CancelledWakeup;

export interface WakeupDeps {
  now: () => number;
  fetch: typeof fetch;
  timeoutMs: number;
}

const productionDeps: WakeupDeps = {
  now: () => Date.now(),
  fetch: (input, init) => globalThis.fetch(input, init),
  timeoutMs: DELIVERY_TIMEOUT_MS,
};

function isCancelled(stored: StoredWakeup): stored is CancelledWakeup {
  return 'cancelledVersion' in stored;
}

function nextSeq(stored: StoredWakeup | undefined): number {
  return (stored === undefined ? 0 : stored.seq ?? 0) + 1;
}

export class Wakeup {
  private readonly deps: WakeupDeps;

  constructor(
    private readonly state: DurableObjectState,
    private readonly env: WakeupEnv,
    deps?: Partial<WakeupDeps>,
  ) {
    this.deps = { ...productionDeps, ...deps };
  }

  async fetch(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname;
    const text = await request.text();
    if (request.method === 'POST' && path === '/schedule') {
      const command = parseScheduleCommand(text);
      if (command === null) return jsonResponse(400, { error: 'invalid schedule command' });
      return this.schedule(command);
    }
    if (request.method === 'POST' && path === '/cancel') {
      const command = parseCancelCommand(text);
      if (command === null) return jsonResponse(400, { error: 'invalid cancel command' });
      return this.cancel(command);
    }
    return jsonResponse(404, { error: 'not found' });
  }

  async alarm(): Promise<void> {
    try {
      await this.fire();
    } catch (error) {
      logError('wakeup.alarm_failed', { error: describeError(error) });
    }
  }

  private async read(): Promise<StoredWakeup | undefined> {
    return this.state.storage.get<StoredWakeup>(RECORD_STORAGE_KEY);
  }

  private async readScheduled(): Promise<ScheduledWakeup | null> {
    const stored = await this.read();
    if (stored === undefined || isCancelled(stored)) return null;
    return stored;
  }

  private async schedule(command: ScheduleCommand): Promise<Response> {
    const stored = await this.read();
    if (stored !== undefined) {
      const stale = isCancelled(stored) ? command.version <= stored.cancelledVersion : command.version < stored.version;
      if (stale) {
        logInfo('wakeup.schedule_ignored', { key: command.key, version: command.version });
        return jsonResponse(200, { ignored: true });
      }
    }
    const record: ScheduledWakeup = {
      key: command.key,
      at: command.at,
      version: command.version,
      attempt: 0,
      seq: nextSeq(stored),
    };
    await this.state.storage.put(RECORD_STORAGE_KEY, record);
    await this.state.storage.setAlarm(command.at);
    logInfo('wakeup.scheduled', { key: command.key, at: command.at, version: command.version });
    return jsonResponse(200, { scheduled: true, at: command.at, version: command.version });
  }

  private async cancel(command: CancelCommand): Promise<Response> {
    const stored = await this.read();
    if (stored !== undefined) {
      const newerOrSame = isCancelled(stored) ? stored.cancelledVersion >= command.version : stored.version > command.version;
      if (newerOrSame) {
        logInfo('wakeup.cancel_ignored', { key: command.key, version: command.version });
        return jsonResponse(200, { ignored: true });
      }
    }
    await this.state.storage.put(RECORD_STORAGE_KEY, { cancelledVersion: command.version, seq: nextSeq(stored) });
    await this.state.storage.deleteAlarm();
    logInfo('wakeup.cancelled', { key: command.key, version: command.version });
    return jsonResponse(200, { cancelled: true, version: command.version });
  }

  private async fire(): Promise<void> {
    const fired = await this.readScheduled();
    if (fired === null) return;
    const outcome = await this.deliver(fired);
    if (outcome === 'retry') {
      await this.scheduleRetry(fired);
      return;
    }
    await this.clearIfStillCurrent(fired);
  }

  private async deliver(fired: ScheduledWakeup): Promise<DeliveryOutcome> {
    try {
      const targetUrl = targetUrlFor(fired.key, this.env.VERCEL_ORIGIN);
      const body = JSON.stringify({ key: fired.key, at: fired.at, version: fired.version });
      const timestamp = String(Math.floor(this.deps.now() / 1000));
      const signature = await signWakeup(this.env.WAKEUP_SIGNING_SECRET, timestamp, body);
      const status = await this.postWithTimeout(targetUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-wakeup-timestamp': timestamp, 'x-wakeup-signature': signature },
        body,
      });
      const outcome = classifyStatus(status);
      const fields = { key: fired.key, version: fired.version, attempt: fired.attempt, status };
      if (outcome === 'delivered') logInfo('wakeup.delivered', fields);
      else if (outcome === 'permanent') logError('wakeup.rejected', fields);
      else logError('wakeup.delivery_failed', fields);
      return outcome;
    } catch (error) {
      logError('wakeup.delivery_error', { key: fired.key, version: fired.version, attempt: fired.attempt, error: describeError(error) });
      return 'retry';
    }
  }

  private async postWithTimeout(url: string, init: RequestInit): Promise<number> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.deps.timeoutMs);
    try {
      const response = await this.deps.fetch(url, { ...init, signal: controller.signal });
      return response.status;
    } finally {
      clearTimeout(timer);
    }
  }

  private async scheduleRetry(fired: ScheduledWakeup): Promise<void> {
    const current = await this.readScheduled();
    if (current === null || current.seq !== fired.seq) return;
    const attempt = fired.attempt + 1;
    if (attempt > MAX_RETRY_ATTEMPTS) {
      logError('wakeup.gave_up', { key: fired.key, version: fired.version, attempts: fired.attempt });
      await this.retire(fired);
      return;
    }
    const nextAt = this.deps.now() + RETRY_BACKOFF_MS[attempt - 1];
    await this.state.storage.put(RECORD_STORAGE_KEY, { ...current, attempt, seq: nextSeq(current) });
    await this.state.storage.setAlarm(nextAt);
    logInfo('wakeup.retry_scheduled', { key: fired.key, version: fired.version, attempt, at: nextAt });
  }

  private async clearIfStillCurrent(fired: ScheduledWakeup): Promise<void> {
    const current = await this.readScheduled();
    if (current === null || current.seq !== fired.seq) return;
    await this.retire(fired);
  }

  private async retire(fired: ScheduledWakeup): Promise<void> {
    await this.state.storage.put(RECORD_STORAGE_KEY, { cancelledVersion: fired.version, seq: nextSeq(fired) });
  }
}
