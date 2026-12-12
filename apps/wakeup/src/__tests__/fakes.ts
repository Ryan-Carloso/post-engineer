import type { DurableObjectId, DurableObjectNamespace, DurableObjectState, DurableObjectStorage, DurableObjectStub, WakeupEnv } from '../cloudflare-types';
import { Wakeup } from '../wakeup';
import type { WakeupDeps } from '../wakeup';

const API_TOKEN = 'test-api-token';
export const SIGNING_SECRET = 'test-secret';
export const ORIGIN = 'https://web.example.test';

class FakeStorage implements DurableObjectStorage {
  readonly values = new Map<string, unknown>();
  alarm: number | null = null;
  readonly setAlarmCalls: number[] = [];
  deleteAlarmCalls = 0;

  async get<T>(key: string): Promise<T | undefined> {
    return this.values.has(key) ? (structuredClone(this.values.get(key)) as T) : undefined;
  }

  async put<T>(key: string, value: T): Promise<void> {
    this.values.set(key, structuredClone(value));
  }

  async delete(key: string): Promise<boolean> {
    return this.values.delete(key);
  }

  async deleteAll(): Promise<void> {
    this.values.clear();
  }

  async getAlarm(): Promise<number | null> {
    return this.alarm;
  }

  async setAlarm(scheduledTime: number | Date): Promise<void> {
    const time = typeof scheduledTime === 'number' ? scheduledTime : scheduledTime.getTime();
    this.alarm = time;
    this.setAlarmCalls.push(time);
  }

  async deleteAlarm(): Promise<void> {
    this.alarm = null;
    this.deleteAlarmCalls++;
  }
}

class FakeId implements DurableObjectId {
  constructor(readonly name: string) {}

  toString(): string {
    return `id:${this.name}`;
  }
}

class FakeState implements DurableObjectState {
  readonly storage = new FakeStorage();

  constructor(readonly id: DurableObjectId) {}
}

export interface Harness {
  env: WakeupEnv;
  objects: Map<string, { state: FakeState; wakeup: Wakeup }>;
  object(key: string): { state: FakeState; wakeup: Wakeup };
}

export function createHarness(deps: Partial<WakeupDeps>, overrides: Partial<WakeupEnv> = {}): Harness {
  const objects = new Map<string, { state: FakeState; wakeup: Wakeup }>();
  const env = {} as WakeupEnv;
  const namespace: DurableObjectNamespace = {
    idFromName: (name) => new FakeId(name),
    get: (id): DurableObjectStub => {
      const name = (id as FakeId).name;
      let entry = objects.get(name);
      if (entry === undefined) {
        const state = new FakeState(id);
        entry = { state, wakeup: new Wakeup(state, env, deps) };
        objects.set(name, entry);
      }
      const target = entry.wakeup;
      return { fetch: (input, init) => target.fetch(input instanceof Request ? input : new Request(input, init)) };
    },
  };
  Object.assign(env, { WAKEUP: namespace, WAKEUP_API_TOKEN: API_TOKEN, WAKEUP_SIGNING_SECRET: SIGNING_SECRET, VERCEL_ORIGIN: ORIGIN }, overrides);
  return {
    env,
    objects,
    object(key) {
      const entry = objects.get(key);
      if (entry === undefined) throw new Error(`no durable object for ${key}`);
      return entry;
    },
  };
}

export function putRequest(key: string, body: unknown, token: string | null = API_TOKEN): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (token !== null) headers.authorization = `Bearer ${token}`;
  return new Request(`https://wakeup.example.test/v1/wakeups/${key}`, { method: 'PUT', headers, body: JSON.stringify(body) });
}

export function deleteRequest(key: string, version: number | string, token: string | null = API_TOKEN): Request {
  const headers: Record<string, string> = {};
  if (token !== null) headers.authorization = `Bearer ${token}`;
  return new Request(`https://wakeup.example.test/v1/wakeups/${key}?version=${version}`, { method: 'DELETE', headers });
}
