import { describe, expect, it, vi } from 'vitest';
import { attachedUploadState, createResumableUpload, stepUpload } from '@/lib/upload/resumable/driver';
import { parseUploadState } from '@/lib/upload/resumable/hop';
import type { ChunkOutcome, ResumableProtocol, ResumableStateBase } from '@/lib/upload/resumable/types';

interface State extends ResumableStateBase {
  offset: number;
  total: number;
}

type Out = ChunkOutcome<State, string>;

function protocol(overrides: Partial<ResumableProtocol<State, string>>): ResumableProtocol<State, string> {
  return {
    start: async (bytes) => ({ offset: 0, total: bytes.length, restarts: 0 }),
    verify: async (state) => ({ kind: 'progress', state, sentBytes: 0 }),
    send: async (state): Promise<Out> => ({ kind: 'done', result: 'ok' + String(state.offset) }),
    nextChunkBytes: (state) => state.total - state.offset,
    totalOf: (state) => state.total,
    fail: (failure) => new Error(failure.message),
    ...overrides,
  };
}

const BYTES = new Uint8Array(10);
const noSleep = async (): Promise<void> => undefined;

describe('resumable driver', () => {
  it('sends chunk after chunk until the protocol reports done', async () => {
    const send = vi.fn(async (state: State): Promise<Out> =>
      state.offset + 5 >= state.total
        ? { kind: 'done', result: 'finished' }
        : { kind: 'progress', state: { ...state, offset: state.offset + 5 }, sentBytes: 5 },
    );
    const upload = createResumableUpload(protocol({ send }), { sleep: noSleep });
    const step = await stepUpload(upload, undefined, BYTES);

    expect(step).toEqual({ done: true, result: 'finished' });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('gives up after a bounded number of failed sends with a verify that shows no progress', async () => {
    const send = vi.fn(async (): Promise<Out> => ({ kind: 'transient', status: 503 }));
    const sleep = vi.fn(async (_ms: number): Promise<void> => undefined);
    const upload = createResumableUpload(protocol({ send }), { sleep });

    const error = await stepUpload(upload, undefined, BYTES).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(Error);
    expect(send.mock.calls.length).toBeLessThanOrEqual(5);
    expect(sleep.mock.calls.map((call) => call[0])).toContain(5_000);
    expect(attachedUploadState(error)).toMatchObject({ total: 10 });
  });

  it('restarts an expired session a limited number of times', async () => {
    const start = vi.fn(async (bytes: Uint8Array): Promise<State> => ({ offset: 0, total: bytes.length, restarts: 0 }));
    const upload = createResumableUpload(
      protocol({ start, send: async () => ({ kind: 'expired', status: 404 }) }),
      { sleep: noSleep },
    );

    await expect(stepUpload(upload, undefined, BYTES)).rejects.toThrow(/expired again after 2 restarts/);
    expect(start).toHaveBeenCalledTimes(3);
  });

  it('cuts the session creation with the hop deadline', async () => {
    const deadline = new AbortController();
    let createSignal: AbortSignal | undefined;
    const start = vi.fn(async (bytes: Uint8Array, signal: AbortSignal): Promise<State> => {
      createSignal = signal;
      return { offset: 0, total: bytes.length, restarts: 0 };
    });
    const upload = createResumableUpload(protocol({ start }), { sleep: noSleep });

    await stepUpload(upload, undefined, BYTES, deadline.signal);
    expect(createSignal?.aborted).toBe(false);
    deadline.abort();
    expect(createSignal?.aborted).toBe(true);
  });

  it('aborts the session creation of a hop whose deadline already passed', async () => {
    const start = vi.fn(async (bytes: Uint8Array, signal: AbortSignal): Promise<State> => {
      expect(signal.aborted).toBe(true);
      return { offset: 0, total: bytes.length, restarts: 0 };
    });
    const deadline = new AbortController();
    deadline.abort();
    const upload = createResumableUpload(protocol({ start }), { sleep: noSleep });

    const step = await stepUpload(upload, undefined, BYTES, deadline.signal);

    expect(start).toHaveBeenCalledTimes(1);
    expect(step.done).toBe(false);
  });

  it('parks at the deadline and fails a state that stalls hop after hop', async () => {
    const upload = createResumableUpload(protocol({}), { sleep: noSleep });
    const expired = new Date(0);
    let state = await upload.start(BYTES);
    for (let hop = 0; hop < 3; hop += 1) {
      const step = await upload.continue(state, BYTES, expired);
      expect(step.done).toBe(false);
      if (!step.done) state = step.state;
    }
    expect(state.stalls).toBe(3);
    await expect(upload.continue(state, BYTES, expired)).rejects.toThrow(/no progress in 4 consecutive hops/);
  });

  it('resets the stall count when a hop sends bytes', async () => {
    const send = async (state: State): Promise<Out> => ({ kind: 'progress', state: { ...state, offset: state.offset + 1 }, sentBytes: 1 });
    const upload = createResumableUpload(protocol({ send }), { sleep: noSleep });
    const abort = new AbortController();
    const state: State = { offset: 0, total: 10, restarts: 0, stalls: 2 };
    let calls = 0;
    const counted = createResumableUpload(
      protocol({
        send: async (current) => {
          calls += 1;
          if (calls === 2) abort.abort();
          return send(current);
        },
      }),
      { sleep: noSleep },
    );
    const step = await counted.continue(state, BYTES, abort.signal);
    expect(upload).toBeDefined();
    expect(step.done).toBe(false);
    if (!step.done) expect(step.state.stalls).toBe(0);
  });
});

describe('parseUploadState', () => {
  it('accepts a well-formed YouTube state and rejects anything else', () => {
    const good = { kind: 'youtube', v: 1, restarts: 0, sessionUri: 'https://up.example/s', offset: 4, total: 8 };
    expect(parseUploadState(good)).toEqual(good);
    expect(parseUploadState({ ...good, sessionUri: 'http://up.example/s' })).toBeNull();
    expect(parseUploadState({ ...good, offset: 9 })).toBeNull();
    expect(parseUploadState({ ...good, v: 2 })).toBeNull();
    expect(parseUploadState({ ...good, kind: '3speak' })).toBeNull();
    expect(parseUploadState(null)).toBeNull();
  });

  it('accepts a LinkedIn state only with usable parts', () => {
    const part = { url: 'https://up.example/p1', first: 0, last: 7, etag: null };
    const good = { kind: 'linkedin', v: 1, restarts: 0, video: 'urn:li:video:1', uploadToken: 't', total: 8, expiresAt: null, parts: [part] };
    expect(parseUploadState(good)).toEqual(good);
    expect(parseUploadState({ ...good, parts: [] })).toBeNull();
    expect(parseUploadState({ ...good, parts: [{ ...part, last: -1 }] })).toBeNull();
  });
});
