import 'server-only';

import axios, { type AxiosError } from 'axios';
import { InstagramApiError } from '@/lib/errors';
import { logger } from '@/lib/logger';
import { readMetaErrorCode, readMetaErrorSubcode } from '@/lib/meta-error-code';

const INSTAGRAM_GRAPH = 'https://graph.instagram.com';
const INSTAGRAM_REQUEST_TIMEOUT_MS = 15_000;

export interface InstagramPublishResult {
  mediaId: string;
  postId: string;
  permalink?: string;
}

export type InstagramContainerState = 'processing' | 'ready' | 'published';

function axiosMessage(axiosError: AxiosError<Record<string, unknown>>): string {
  const responseData = axiosError.response?.data;
  if (!responseData) return axiosError.message;
  const candidates = [responseData.error_message, responseData.message, responseData.error_description, responseData.error];
  const text = candidates.find((value): value is string => typeof value === 'string' && value !== '');
  if (text !== undefined) return text;
  const rawError = responseData.error;
  if (typeof rawError === 'object' && rawError !== null) {
    const errObj = rawError as Record<string, unknown>;
    return typeof errObj.message === 'string' ? errObj.message : JSON.stringify(rawError);
  }
  return JSON.stringify(responseData);
}

export function throwInstagramApiError(error: unknown, context: string, { log }: { log: boolean } = { log: true }): never {
  const asError = error instanceof Error ? error : new Error(String(error));
  if (axios.isAxiosError(error)) {
    const axiosError = error as AxiosError<Record<string, unknown>>;
    const responseData = axiosError.response?.data;
    const message = axiosMessage(axiosError);
    if (log) {
      logger.error('[instagram] API ERROR', asError, {
        context,
        status: axiosError.response?.status,
        message,
        responseData,
      });
    }
    throw new InstagramApiError(message, axiosError.response?.status ?? 500, asError, readMetaErrorCode(responseData), readMetaErrorSubcode(responseData));
  }
  if (log) {
    logger.error('[instagram] NON-AXIOS ERROR', asError, { context, message: asError.message });
  }
  throw new InstagramApiError(asError.message, 500, asError, undefined, undefined, {
    remoteTerminal: error instanceof InstagramApiError && error.remoteTerminal === true,
  });
}

function requestConfig(params: Record<string, unknown>, signal: AbortSignal | undefined): Record<string, unknown> {
  return { params, timeout: INSTAGRAM_REQUEST_TIMEOUT_MS, ...(signal === undefined ? {} : { signal }) };
}

export interface InstagramContainerInput {
  apiVersion: string;
  igUserId: string;
  accessToken: string;
  caption: string;
  mediaUrl: string;
  isVideo: boolean;
  aiLabel: boolean;
  signal?: AbortSignal;
}

export async function createInstagramContainer(input: InstagramContainerInput): Promise<string> {
  const { isVideo, mediaUrl } = input;
  const containerResponse = await axios.post(
    `${INSTAGRAM_GRAPH}/${input.apiVersion}/${input.igUserId}/media`,
    null,
    requestConfig(
      {
        caption: input.caption,
        access_token: input.accessToken,
        ...(isVideo
          ? { media_type: 'REELS', video_url: mediaUrl, ...(input.aiLabel ? { is_ai_generated: true } : {}) }
          : { image_url: mediaUrl }),
      },
      input.signal,
    ),
  );
  const { id: creationId } = containerResponse.data as { id: string };
  return creationId;
}

export async function readInstagramContainer(
  apiVersion: string,
  creationId: string,
  accessToken: string,
  signal?: AbortSignal,
): Promise<InstagramContainerState> {
  const response = await axios.get(
    `${INSTAGRAM_GRAPH}/${apiVersion}/${creationId}`,
    requestConfig({ fields: 'status_code', access_token: accessToken }, signal),
  );
  const status = (response.data as { status_code?: string }).status_code;
  if (status === 'FINISHED') return 'ready';
  if (status === 'PUBLISHED') return 'published';
  if (status === 'ERROR' || status === 'EXPIRED') {
    throw new InstagramApiError(
      `Instagram media processing failed (creation ${creationId}, status ${status})`,
      400,
      undefined,
      undefined,
      undefined,
      { remoteTerminal: true },
    );
  }
  return 'processing';
}

export async function publishInstagramContainer(
  apiVersion: string,
  igUserId: string,
  accessToken: string,
  creationId: string,
  signal?: AbortSignal,
): Promise<InstagramPublishResult> {
  const publishResponse = await axios.post(
    `${INSTAGRAM_GRAPH}/${apiVersion}/${igUserId}/media_publish`,
    null,
    requestConfig({ creation_id: creationId, access_token: accessToken }, signal),
  );
  const published = publishResponse.data as { id: string };

  let permalink: string | undefined;
  try {
    const permalinkResponse = await axios.get(
      `${INSTAGRAM_GRAPH}/${apiVersion}/${published.id}`,
      requestConfig({ fields: 'permalink', access_token: accessToken }, signal),
    );
    permalink = (permalinkResponse.data as { permalink?: string }).permalink;
  } catch (error) {
    logger.warn('[instagram] permalink read failed after publish', { creationId, error: String(error) });
  }
  return { mediaId: creationId, postId: published.id, permalink };
}
