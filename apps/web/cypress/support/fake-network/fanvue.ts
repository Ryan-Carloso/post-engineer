import { fanvuePost, type FakeState } from './state';
import type { FakeReply, FakeRequest } from './types';

const MISSING_UUID = { message: 'postUuid is required' };

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

function postUuidOf(path: string): string {
  const segments = path.split('/').filter((segment) => segment !== '');
  return segments[segments.length - 1] ?? '';
}

function fanvueUpdate(state: FakeState, request: FakeRequest): FakeReply {
  const uuid = postUuidOf(request.path);
  if (uuid === '') return { status: 400, body: MISSING_UUID };
  const post = fanvuePost(state, uuid);
  const body = record(request.body);
  if (typeof body.publishAt === 'string') post.publishAt = body.publishAt;
  if (typeof body.text === 'string') post.text = body.text;
  return { status: 200, body: { uuid: post.uuid, text: post.text, publishAt: post.publishAt } };
}

function fanvueDelete(state: FakeState, request: FakeRequest): FakeReply {
  const uuid = postUuidOf(request.path);
  if (uuid === '') return { status: 400, body: MISSING_UUID };
  state.fanvue.delete(uuid);
  return { status: 204 };
}

function fanvueRead(state: FakeState, request: FakeRequest): FakeReply {
  const uuid = postUuidOf(request.path);
  if (uuid === '') return { status: 400, body: MISSING_UUID };
  const post = fanvuePost(state, uuid);
  return {
    status: 200,
    body: {
      uuid: post.uuid,
      text: post.text,
      publishAt: post.publishAt,
      isVisible: post.isVisible,
      url: `https://www.fanvue.com/posts/${post.uuid}`,
    },
  };
}

export function fanvueReply(state: FakeState, request: FakeRequest): FakeReply {
  if (request.method === 'PATCH') return fanvueUpdate(state, request);
  if (request.method === 'DELETE') return fanvueDelete(state, request);
  if (request.method === 'GET') return fanvueRead(state, request);
  return { status: 405, body: { message: `Fanvue has no ${request.method} on this post` } };
}
