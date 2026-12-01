import { describe, expect, it } from 'vitest';

import { pipelineMoveBody } from '@/lib/pipeline-client';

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
