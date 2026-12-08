import { HttpStatusError } from '@/lib/errors';

export async function parseJsonBody<T>(response: Response): Promise<T | null> {
  try {
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

export async function throwForBadResponse(response: Response, fallback: string): Promise<never> {
  const data = await parseJsonBody<{ error?: unknown; code?: unknown }>(response);
  const message = typeof data?.error === 'string' && data.error.length > 0 ? data.error : fallback;
  const code = typeof data?.code === 'string' && data.code.length > 0 ? data.code : undefined;
  throw new HttpStatusError(message, response.status, code);
}
