import { startFakeNetwork, type FakeNetworkServer } from './server';
import type { FakeCall, FakeFailRule, FakeNetworkName } from './types';

const PORT_KEY = 'E2E_FAKE_NETWORKS_PORT';
const DEFAULT_PORT = 3457;
const NETWORKS: readonly FakeNetworkName[] = ['youtube', 'facebook', 'fanvue'];

export interface FakeNetworkEnv {
  readonly [key: string]: string | undefined;
}

let starting: Promise<FakeNetworkServer> | null = null;

function portOf(env: FakeNetworkEnv): number {
  const raw = env[PORT_KEY];
  if (raw === undefined || raw === '') return DEFAULT_PORT;
  const port = Number.parseInt(raw, 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`${PORT_KEY} must be a TCP port, got "${raw}"`);
  }
  return port;
}

function fakeServer(env: FakeNetworkEnv): Promise<FakeNetworkServer> {
  if (starting === null) starting = startFakeNetwork(portOf(env));
  return starting;
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('fakeNetwork:failNext needs a rule object');
  }
  return value as Record<string, unknown>;
}

function networkOf(value: unknown): FakeNetworkName {
  const match = NETWORKS.find((network) => network === value);
  if (match === undefined) throw new Error(`fakeNetwork:failNext needs a network of ${NETWORKS.join(', ')}`);
  return match;
}

function numberOrUndefined(value: unknown, field: string): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new Error(`fakeNetwork:failNext ${field} must be a non-negative number`);
  }
  return value;
}

function stringOrUndefined(value: unknown, field: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value === '') {
    throw new Error(`fakeNetwork:failNext ${field} must be a non-empty string`);
  }
  return value;
}

export function failRuleOf(raw: unknown): FakeFailRule {
  const value = record(raw);
  if (typeof value.method !== 'string' || value.method === '') {
    throw new Error('fakeNetwork:failNext needs an HTTP method');
  }
  return {
    network: networkOf(value.network),
    method: value.method,
    status: numberOrUndefined(value.status, 'status'),
    message: stringOrUndefined(value.message, 'message'),
    delayMs: numberOrUndefined(value.delayMs, 'delayMs'),
  };
}

export async function startFakeNetworkTask(env: FakeNetworkEnv = process.env): Promise<{ port: number }> {
  const server = await fakeServer(env);
  return { port: server.port };
}

export async function fakeNetworkCalls(env: FakeNetworkEnv = process.env): Promise<FakeCall[]> {
  const server = await fakeServer(env);
  return server.calls();
}

export async function resetFakeNetworkCalls(env: FakeNetworkEnv = process.env): Promise<null> {
  const server = await fakeServer(env);
  server.reset();
  return null;
}

export async function scriptFakeNetworkFailure(raw: unknown, env: FakeNetworkEnv = process.env): Promise<null> {
  const server = await fakeServer(env);
  server.failNext(failRuleOf(raw));
  return null;
}
