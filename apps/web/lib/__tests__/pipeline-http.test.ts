import { describe, expect, it } from 'vitest';
import { pipelineFailureResponse } from '@/lib/pipeline-http';

describe('pipelineFailureResponse', () => {
  it('renders a plain 403 without persona fields', async () => {
    const response = pipelineFailureResponse({ status: 403, error: 'Only the account owner can reject a pipeline post.' });
    expect(response.status).toBe(403);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toEqual({ success: false, error: 'Only the account owner can reject a pipeline post.' });
    expect(body.code).toBeUndefined();
    expect(body.personaId).toBeUndefined();
  });

  it('renders a persona_scope_denied 403 with the persona', async () => {
    const response = pipelineFailureResponse({
      status: 403,
      error: 'This API key cannot access persona persona-1.',
      code: 'persona_scope_denied',
      personaId: 'persona-1',
    });
    expect(response.status).toBe(403);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toEqual({
      success: false,
      error: 'This API key cannot access persona persona-1.',
      code: 'persona_scope_denied',
      personaId: 'persona-1',
    });
  });

  it('renders a 400 with only the error', async () => {
    const response = pipelineFailureResponse({ status: 400, error: 'title is required.' });
    expect(response.status).toBe(400);
    expect((await response.json()) as Record<string, unknown>).toEqual({ success: false, error: 'title is required.' });
  });

  it('renders a 409 without persona fields', async () => {
    const response = pipelineFailureResponse({ status: 409, error: 'That status change is not allowed.' });
    expect(response.status).toBe(409);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toEqual({ success: false, error: 'That status change is not allowed.' });
    expect(body.code).toBeUndefined();
    expect(body.personaId).toBeUndefined();
  });
});
