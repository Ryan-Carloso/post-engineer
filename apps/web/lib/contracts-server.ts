import { NextResponse } from 'next/server';
import { z } from 'zod';

import { apiErrorResponse } from './api-error';
import { readRequestJson } from '@/lib/request-body';

export type ReadBodyResult<Body> =
  | { ok: true; body: Body }
  | { ok: false; response: NextResponse };

export async function readBody<Endpoint extends { method: string; path: string; body?: z.ZodType | undefined }>(
  contract: Endpoint,
  request: Request,
  options?: { logMessage?: string },
): Promise<ReadBodyResult<z.output<Exclude<Endpoint['body'], undefined>>>> {
  const route = `${contract.method} ${contract.path}`;
  const schema = contract.body;
  if (schema === undefined) {
    throw new Error(`readBody: contract ${route} has no body schema.`);
  }
  const read = await readRequestJson(request, route, {
    malformed: () => apiErrorResponse(400, 'Invalid JSON payload.', { route, code: 'VALIDATION_FAILED', field: 'body' }),
  });
  if (!read.ok) return read;
  const parsed = schema.safeParse(read.value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue.path.join('.');
    const logMessage = options?.logMessage ?? `Invalid ${contract.path} request.`;
    return {
      ok: false,
      response: apiErrorResponse(
        400,
        `Invalid request: ${field.length > 0 ? `${field}: ` : ''}${issue.message}`.slice(0, 500),
        {
          route,
          code: 'VALIDATION_FAILED',
          logMessage,
          extra: { field: field.slice(0, 200) },
        },
      ),
    };
  }
  return { ok: true, body: parsed.data as z.output<Exclude<Endpoint['body'], undefined>> };
}
