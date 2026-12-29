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

export function isAmbiguousInstagramError(error: unknown): boolean {
  if (!(error instanceof InstagramApiError)) return false;
  if (error.providerCode === 1 || error.providerCode === 2) return true;
  if (error.providerSubcode === 2207006 || error.providerSubcode === 2207008) return true;
  return (error.statusCode >= 500 || error.statusCode === 408) && error.ambiguousTransport === true;
}

export function throwInstagramApiError(error: unknown, context: string, { log }: { log: boolean } = { log: true }): never {
  if (error instanceof InstagramApiError) throw error;
  const asError = error instanceof Error ? error : new Error(String(error));
  if (axios.isAxiosError(error)) {
    const axiosError = error as AxiosError<Record<string, unknown>>;
    const responseData = axiosError.response?.data;
    const message = axiosMessage(axiosError);
    const status = axiosError.response?.status ?? 500;
    const providerCode = readMetaErrorCode(responseData);
    const providerSubcode = readMetaErrorSubcode(responseData);
    const retryable =
      status >= 500 ||
      status === 408 ||
      providerCode === 1 ||
      providerCode === 2 ||
      providerSubcode === 2207006 ||
      providerSubcode === 2207008;
    if (log && retryable) {
      logger.warn('[instagram] API error, will reconcile or retry', {
        context,
        status: axiosError.response?.status,
        message,
      });
    } else if (log) {
      logger.error('[instagram] API ERROR', asError, {
        context,
        status: axiosError.response?.status,
        message,
        responseData,
      });
    }
    throw new InstagramApiError(message, status, asError, providerCode, providerSubcode, { ambiguousTransport: true });
  }
  if (log) {
    logger.error('[instagram] NON-AXIOS ERROR', asError, { context, message: asError.message });
  }
  throw new InstagramApiError(asError.message, 500, asError);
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
  children?: string[];
  isCarouselItem?: boolean;
}

export async function createInstagramContainer(input: InstagramContainerInput): Promise<string> {
  const containerResponse = await axios.post(
    `${INSTAGRAM_GRAPH}/${input.apiVersion}/${input.igUserId}/media`,
    null,
    requestConfig(containerParams(input), input.signal),
  );
  const { id: creationId } = containerResponse.data as { id: string };
  return creationId;
}

function containerParams(input: InstagramContainerInput): Record<string, unknown> {
  const { isVideo, mediaUrl } = input;
  if (input.children !== undefined) {
    return {
      caption: input.caption,
      access_token: input.accessToken,
      media_type: 'CAROUSEL',
      children: input.children.join(','),
      ...(input.aiLabel ? { is_ai_generated: true } : {}),
    };
  }
  if (input.isCarouselItem === true) {
    return {
      access_token: input.accessToken,
      image_url: mediaUrl,
      is_carousel_item: true,
    };
  }
  return {
    caption: input.caption,
    access_token: input.accessToken,
    ...(isVideo
      ? { media_type: 'REELS', video_url: mediaUrl, ...(input.aiLabel ? { is_ai_generated: true } : {}) }
      : { image_url: mediaUrl }),
  };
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

export interface InstagramRecentMedia {
  id: string;
  caption?: string;
  mediaType?: string;
  permalink?: string;
  timestamp?: string;
}

export async function readRecentInstagramMedia(
  apiVersion: string,
  igUserId: string,
  accessToken: string,
  signal?: AbortSignal,
): Promise<InstagramRecentMedia[]> {
  const response = await axios.get(
    `${INSTAGRAM_GRAPH}/${apiVersion}/${igUserId}/media`,
    requestConfig(
      { fields: 'id,caption,media_type,permalink,timestamp', limit: 25, access_token: accessToken },
      signal,
    ),
  );
  const rows = (response.data as { data?: unknown }).data;
  if (!Array.isArray(rows)) return [];
  const media: InstagramRecentMedia[] = [];
  for (const row of rows) {
    if (typeof row !== 'object' || row === null) continue;
    const record = row as Record<string, unknown>;
    if (typeof record.id !== 'string' || record.id === '') continue;
    const item: InstagramRecentMedia = { id: record.id };
    if (typeof record.caption === 'string') item.caption = record.caption;
    if (typeof record.media_type === 'string') item.mediaType = record.media_type;
    if (typeof record.permalink === 'string') item.permalink = record.permalink;
    if (typeof record.timestamp === 'string') item.timestamp = record.timestamp;
    media.push(item);
  }
  return media;
}
