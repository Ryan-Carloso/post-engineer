import { BlueskyError, blueskyUpstreamDetail } from '@/lib/bluesky';
import { parseRetryAfter } from '@/lib/provider-http-shared';

interface XrpcErrorBody {
  error?: unknown;
  message?: unknown;
}

export interface UpstreamFailure {
  status: number;
  detail: string;
  retryAfterSeconds?: number;
}

export function cleanUpstreamText(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

export function upstreamFailure(step: string, response: Response, body: XrpcErrorBody): UpstreamFailure {
  const detail = blueskyUpstreamDetail(
    step,
    response.status,
    cleanUpstreamText(body.error),
    cleanUpstreamText(body.message),
  );
  const retryAfterSeconds = response.status === 429 ? parseRetryAfter(response) : undefined;
  return {
    status: response.status,
    detail,
    ...(retryAfterSeconds !== undefined && retryAfterSeconds > 0 ? { retryAfterSeconds } : {}),
  };
}

export async function readXrpcErrorBody(response: Response): Promise<XrpcErrorBody> {
  const body = (await response.json().catch(() => ({}))) as XrpcErrorBody;
  return typeof body === 'object' && body !== null ? body : {};
}

export async function blueskyHttpError(
  step: string,
  code: BlueskyError['code'],
  message: string,
  response: Response,
  body?: XrpcErrorBody,
): Promise<BlueskyError> {
  const failure = upstreamFailure(step, response, body ?? (await readXrpcErrorBody(response)));
  return new BlueskyError(response.status === 429 ? 'rate_limited' : code, message, failure);
}
