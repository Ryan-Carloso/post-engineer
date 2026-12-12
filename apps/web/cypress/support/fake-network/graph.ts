import { graphItem, type FakeGraphItem, type FakeState } from './state';
import type { FakeReply, FakeRequest } from './types';

const MISSING_ID = { error: { message: 'Unsupported get request: no object id', code: 100 } };

function fields(value: unknown): Record<string, string> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  const record = value as Record<string, unknown>;
  const fieldsOut: Record<string, string> = {};
  for (const [key, entry] of Object.entries(record)) {
    if (typeof entry === 'string') fieldsOut[key] = entry;
  }
  return fieldsOut;
}

function itemIdOf(path: string): string {
  const segments = path.split('/').filter((segment) => segment !== '');
  return segments[segments.length - 1] ?? '';
}

function applyFields(item: FakeGraphItem, updates: Record<string, string>): void {
  const scheduled = updates.scheduled_publish_time;
  if (scheduled !== undefined) {
    const seconds = Number.parseInt(scheduled, 10);
    if (Number.isNaN(seconds)) throw new Error('scheduled_publish_time must be a unix timestamp');
    item.scheduledPublishTime = seconds;
  }
  const description = updates.description ?? updates.message;
  if (description !== undefined) item.description = description;
}

function graphUpdate(state: FakeState, request: FakeRequest): FakeReply {
  const id = itemIdOf(request.path);
  if (id === '') return { status: 400, body: MISSING_ID };
  const item = graphItem(state, id);
  try {
    applyFields(item, fields(request.body));
  } catch (error) {
    return { status: 400, body: { error: { message: error instanceof Error ? error.message : 'bad request', code: 100 } } };
  }
  return { status: 200, body: { success: true } };
}

function graphDelete(state: FakeState, request: FakeRequest): FakeReply {
  const id = itemIdOf(request.path);
  if (id === '') return { status: 400, body: MISSING_ID };
  state.graph.delete(id);
  return { status: 200, body: { success: true } };
}

function graphRead(state: FakeState, request: FakeRequest): FakeReply {
  const id = itemIdOf(request.path);
  if (id === '') return { status: 400, body: MISSING_ID };
  const item = graphItem(state, id);
  return {
    status: 200,
    body: {
      id: item.id,
      is_published: item.published,
      published: item.published,
      description: item.description,
      scheduled_publish_time: item.scheduledPublishTime,
      permalink_url: `https://www.facebook.com/${item.id}`,
    },
  };
}

export function graphReply(state: FakeState, request: FakeRequest): FakeReply {
  if (request.method === 'POST') return graphUpdate(state, request);
  if (request.method === 'DELETE') return graphDelete(state, request);
  if (request.method === 'GET') return graphRead(state, request);
  return { status: 405, body: { error: { message: `Graph has no ${request.method} on this object`, code: 100 } } };
}
