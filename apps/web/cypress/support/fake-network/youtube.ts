import { youtubeVideo, type FakeState } from './state';
import type { FakeReply, FakeRequest } from './types';

const MISSING_ID = { error: { message: 'id is required', errors: [{ reason: 'required' }] } };

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

function videoId(request: FakeRequest): string {
  const id = request.query.id;
  return id === undefined ? '' : id;
}

function youtubeList(state: FakeState, request: FakeRequest): FakeReply {
  const id = videoId(request);
  if (id === '') return { status: 400, body: MISSING_ID };
  return { status: 200, body: { items: [youtubeVideo(state, id)] } };
}

function youtubeUpdate(state: FakeState, request: FakeRequest): FakeReply {
  const body = record(request.body);
  const id = typeof body.id === 'string' ? body.id : '';
  if (id === '') return { status: 400, body: MISSING_ID };
  const video = youtubeVideo(state, id);
  const snippet = record(body.snippet);
  const status = record(body.status);
  if (Object.keys(snippet).length > 0) video.snippet = snippet;
  if (Object.keys(status).length > 0) video.status = status;
  return { status: 200, body: video };
}

function youtubeDelete(state: FakeState, request: FakeRequest): FakeReply {
  const id = videoId(request);
  if (id === '') return { status: 400, body: MISSING_ID };
  state.youtube.delete(id);
  return { status: 204 };
}

export function youtubeReply(state: FakeState, request: FakeRequest): FakeReply {
  if (request.method === 'GET') return youtubeList(state, request);
  if (request.method === 'PUT') return youtubeUpdate(state, request);
  if (request.method === 'DELETE') return youtubeDelete(state, request);
  return { status: 405, body: { error: { message: `YouTube has no ${request.method} on videos` } } };
}
