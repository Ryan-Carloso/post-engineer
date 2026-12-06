import { describe, expect, it } from 'vitest';
import { pipelineFailureResponse } from '@/lib/pipeline-http';

describe('pipelineFailureResponse', () => {
  it('renders a plain 403 without scope fields', async () => {
    const response = pipelineFailureResponse({ status: 403, error: 'Only the account owner can reject a pipeline post.' });
    expect(response.status).toBe(403);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toEqual({ success: false, error: 'Only the account owner can reject a pipeline post.' });
    expect(body.code).toBeUndefined();
    expect(body.personaId).toBeUndefined();
    expect(body.scope).toBeUndefined();
  });

  it('renders a missing_scope 403 with persona and scope', async () => {
    const response = pipelineFailureResponse({
      status: 403,
      error: 'Missing scope publish for persona persona-1.',
      code: 'missing_scope',
      personaId: 'persona-1',
      scope: 'publish',
    });
    expect(response.status).toBe(403);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toEqual({
      success: false,
      error: 'Missing scope publish for persona persona-1.',
      code: 'missing_scope',
      personaId: 'persona-1',
      scope: 'publish',
    });
  });

  it('renders a 400 with only the error', async () => {
    const response = pipelineFailureResponse({ status: 400, error: 'title is required.' });
    expect(response.status).toBe(400);
    expect((await response.json()) as Record<string, unknown>).toEqual({ success: false, error: 'title is required.' });
  });
});
