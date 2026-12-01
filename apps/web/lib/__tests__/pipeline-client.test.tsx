import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { pipelineMoveBody, usePipelineMoveMutation, usePipelinePostsQuery } from '@/lib/pipeline-client';

describe('pipelineMoveBody', () => {
  it('sends only the status when no move field is given', () => {
    expect(pipelineMoveBody({ id: 'post-1', status: 'video_generating' })).toEqual({ status: 'video_generating' });
  });

  it('sends the rejection reason with the move', () => {
    expect(pipelineMoveBody({ id: 'post-1', status: 'rejected', reason: 'wrong angle' })).toEqual({
      status: 'rejected',
      reason: 'wrong angle',
    });
  });

  it('sends the publish time and the upload id with the move', () => {
    expect(
      pipelineMoveBody({
        id: 'post-1',
        status: 'scheduled',
        publishAt: '2030-06-01T10:00:00.000Z',
        publishNow: false,
        uploadId: 'upload-1',
      }),
    ).toEqual({
      status: 'scheduled',
      publishAt: '2030-06-01T10:00:00.000Z',
      publishNow: false,
      uploadId: 'upload-1',
    });
  });

  it('sends the script and the error with the move', () => {
    expect(pipelineMoveBody({ id: 'post-1', status: 'script_awaiting_approval', script: 'Hello.' })).toEqual({
      status: 'script_awaiting_approval',
      script: 'Hello.',
    });
    expect(pipelineMoveBody({ id: 'post-1', status: 'prompt_failed', error: 'model timed out' })).toEqual({
      status: 'prompt_failed',
      error: 'model timed out',
    });
  });
});


const POST = {
  id: 'post-1',
  title: 'Video post',
  pipelineStatus: 'prompt',
  pipelineError: null,
  script: null,
  rejectedReason: null,
  slotAt: '2030-06-01T10:00:00.000Z',
  status: 'pending',
  personaId: 'persona-1',
  personaName: 'Persona',
  providers: ['youtube'],
  createdByKeyId: null,
  createdByKeyName: null,
  lastMovedByKeyName: null,
  mediaKind: null,
  mediaRef: null,
  mediaUrl: null,
};

function jsonResponse(body: unknown, ok = true): Response {
  return { ok, json: async () => body } as Response;
}

function failingJsonResponse(): Response {
  return { ok: true, json: async () => { throw new Error('not json'); } } as unknown as Response;
}

describe('usePipelinePostsQuery', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function wrapper({ children }: { children: ReactNode }): ReactNode {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  }

  it('returns the posts and the truncation flag', async () => {
    vi.mocked(fetch).mockResolvedValue(jsonResponse({ success: true, posts: [POST], truncated: true }));

    const { result } = renderHook(() => usePipelinePostsQuery(), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual({ posts: [POST], truncated: true });
    expect(fetch).toHaveBeenCalledWith('/api/pipeline/posts');
  });

  it.each([
    ['a non-ok response', jsonResponse({ success: false, error: 'nope' }, false)],
    ['a success:false body', jsonResponse({ success: false, error: 'nope' })],
    ['a non-array posts field', jsonResponse({ success: true, posts: 'nope' })],
    ['an unparseable body', failingJsonResponse()],
  ])('fails with pipeline list failed on %s', async (_label, response) => {
    vi.mocked(fetch).mockResolvedValue(response);

    const { result } = renderHook(() => usePipelinePostsQuery(), { wrapper });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toMatchObject({ message: 'pipeline list failed' });
  });
});

describe('usePipelineMoveMutation', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('patches the post and invalidates the pipeline and calendar queries', async () => {
    vi.mocked(fetch).mockResolvedValue(jsonResponse({ success: true, post: POST }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const wrapper = ({ children }: { children: ReactNode }): ReactNode => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );

    const { result } = renderHook(() => usePipelineMoveMutation(), { wrapper });

    result.current.mutate({ id: 'post-1', status: 'scheduled', publishAt: '2030-06-01T10:00:00.000Z' });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(fetch).toHaveBeenCalledWith('/api/pipeline/posts/post-1', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'scheduled', publishAt: '2030-06-01T10:00:00.000Z' }),
    });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['pipeline-posts'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['schedule-range'] });
  });

  it.each([
    ['a non-ok response', jsonResponse({ success: false, error: 'nope' }, false)],
    ['a success:false body', jsonResponse({ success: false, error: 'nope' })],
    ['an unparseable body', failingJsonResponse()],
  ])('fails with pipeline move failed on %s', async (_label, response) => {
    vi.mocked(fetch).mockResolvedValue(response);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }): ReactNode => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );

    const { result } = renderHook(() => usePipelineMoveMutation(), { wrapper });

    result.current.mutate({ id: 'post-1', status: 'rejected', reason: 'nope' });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toMatchObject({ message: 'pipeline move failed' });
  });
});
