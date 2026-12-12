import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { fakeNetworkReply, networkOfPath, UNKNOWN_NETWORK } from './router';
import { addFailure, createFakeState, recordCall, resetFakeState, takeFailure, type FakeState } from './state';
import type { FakeCall, FakeFailRule, FakeNetworkName, FakeReply, FakeRequest } from './types';

const MAX_BODY_BYTES = 1024 * 1024;
const FORM_CONTENT_TYPE = 'application/x-www-form-urlencoded';
const DEFAULT_FAULT_STATUS = 500;
const DEFAULT_HOST = '127.0.0.1';

export interface FakeNetworkServer {
  port: number;
  calls(): FakeCall[];
  reset(): void;
  failNext(rule: FakeFailRule): void;
  close(): Promise<void>;
}

type Listener = (request: IncomingMessage, response: ServerResponse) => void;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    size += buffer.length;
    if (size > MAX_BODY_BYTES) throw new Error('the fake network refuses a body over 1 MiB');
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function jsonBody(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('the fake network received a body that is not JSON');
  }
}

function bodyOf(contentType: string, text: string): unknown {
  if (text === '') return null;
  if (contentType.includes(FORM_CONTENT_TYPE)) return Object.fromEntries(new URLSearchParams(text));
  if (contentType.includes('json')) return jsonBody(text);
  return text;
}

function faultBody(network: FakeNetworkName, message: string): unknown {
  if (network === 'facebook') return { error: { message } };
  if (network === 'youtube') return { error: { message, errors: [{ reason: 'failedPrecondition' }] } };
  return { message };
}

function faultReply(rule: FakeFailRule): FakeReply {
  const message = rule.message ?? 'the fake network refused this call';
  return { status: rule.status ?? DEFAULT_FAULT_STATUS, body: faultBody(rule.network, message) };
}

function send(response: ServerResponse, reply: FakeReply): void {
  response.statusCode = reply.status;
  if (reply.body === undefined) {
    response.end();
    return;
  }
  response.setHeader('Content-Type', 'application/json');
  response.end(typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body));
}

async function requestOf(request: IncomingMessage): Promise<FakeRequest> {
  const url = new URL(request.url ?? '/', 'http://127.0.0.1');
  const body = bodyOf(request.headers['content-type'] ?? '', await readBody(request));
  return {
    method: (request.method ?? 'GET').toUpperCase(),
    path: url.pathname,
    query: Object.fromEntries(url.searchParams),
    body,
  };
}

function callOf(request: FakeRequest, rule: FakeFailRule | null, authorization: boolean): FakeCall {
  return {
    network: networkOfPath(request.path),
    method: request.method,
    path: request.path,
    query: request.query,
    body: request.body,
    authorization,
    faulted: rule !== null && rule.status !== undefined,
  };
}

async function answer(state: FakeState, incoming: IncomingMessage, response: ServerResponse): Promise<void> {
  const request = await requestOf(incoming);
  const network = networkOfPath(request.path);
  const rule = network === UNKNOWN_NETWORK ? null : takeFailure(state, network, request.method);
  if (rule !== null && rule.delayMs !== undefined) await delay(rule.delayMs);
  recordCall(state, callOf(request, rule, incoming.headers.authorization !== undefined));
  const refused = rule !== null && rule.status !== undefined;
  send(response, refused ? faultReply(rule) : fakeNetworkReply(state, request));
}

function refusal(response: ServerResponse, error: unknown): void {
  response.statusCode = 400;
  response.setHeader('Content-Type', 'application/json');
  const message = error instanceof Error ? error.message : 'the fake network failed this request';
  response.end(JSON.stringify({ message }));
}

function handler(state: FakeState): Listener {
  return (request, response) => {
    answer(state, request, response).catch((error: unknown) => refusal(response, error));
  };
}

function addressPort(server: Server): number {
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('the fake network has no port');
  return address.port;
}

function listen(server: Server, port: number, host: string): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve();
    });
  });
}

export async function startFakeNetwork(port: number, host = DEFAULT_HOST): Promise<FakeNetworkServer> {
  const state = createFakeState();
  const server = createServer(handler(state));
  await listen(server, port, host);
  return {
    port: addressPort(server),
    calls: () => state.calls.map((call) => ({ ...call })),
    reset: () => resetFakeState(state),
    failNext: (rule) => addFailure(state, rule),
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error === undefined ? resolve() : reject(error)));
      }),
  };
}
