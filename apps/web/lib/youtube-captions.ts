import 'server-only';

import { z } from 'zod';
import type { OAuth2Client } from 'google-auth-library';
import { getYouTubeClient } from '@/lib/youtube';
import { isInsufficientScopeError } from '@/lib/youtube-analytics';
import { httpStatusOf } from '@/lib/account-break';

export const CAPTION_DOWNLOAD_DOCS_URL = 'https://developers.google.com/youtube/v3/docs/captions/download';
export const CAPTION_STORAGE_POLICY_URL = 'https://developers.google.com/youtube/terms/developer-policies';
export const CAPTION_TEXT_MAX_STORAGE_DAYS = 30;

const CAPTIONS_LIST_QUOTA_UNITS = 50;
const CAPTIONS_DOWNLOAD_QUOTA_UNITS = 200;
export const CAPTION_PROBE_QUOTA_UNITS = CAPTIONS_LIST_QUOTA_UNITS + CAPTIONS_DOWNLOAD_QUOTA_UNITS;

const CAPTIONS_LIST_TIMEOUT_MS = 15_000;
const CAPTIONS_DOWNLOAD_TIMEOUT_MS = 30_000;

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

export const CAPTION_FORMATS = ['srt', 'vtt'] as const;
export type CaptionFormat = (typeof CAPTION_FORMATS)[number];

const captionItemSchema = z.object({
  id: z.string().min(1),
  snippet: z.object({
    videoId: z.string().min(1),
    language: z.string().min(1),
    trackKind: z.enum(['asr', 'standard', 'forced']),
    status: z.enum(['serving', 'syncing', 'failed']),
    lastUpdated: z.iso.datetime({ offset: true }),
    isDraft: z.boolean(),
  }),
});

const captionListSchema = z.object({ items: z.array(captionItemSchema) });

type CaptionItem = z.infer<typeof captionItemSchema>;

export interface CaptionTrack {
  id: string;
  language: string;
  trackKind: CaptionItem['snippet']['trackKind'];
  status: CaptionItem['snippet']['status'];
  lastUpdated: string;
  isDraft: boolean;
}

type CaptionFailure = { kind: 'scope_missing' } | { kind: 'forbidden' } | { kind: 'not_found' };

export type CaptionProbeResult =
  | { kind: 'ok'; tracks: CaptionTrack[]; track: CaptionTrack; text: string }
  | { kind: 'not_ready'; tracks: CaptionTrack[] }
  | CaptionFailure;

export function isYouTubeVideoId(value: string): boolean {
  return VIDEO_ID.test(value);
}

function assertVideoId(videoId: string): void {
  if (!isYouTubeVideoId(videoId)) throw new Error(`Invalid YouTube video id: ${JSON.stringify(videoId)}`);
}

function toTrack(item: CaptionItem, videoId: string): CaptionTrack {
  if (item.snippet.videoId !== videoId) {
    throw new Error(`captions.list returned track ${item.id} of video ${item.snippet.videoId}, not ${videoId}`);
  }
  return {
    id: item.id,
    language: item.snippet.language,
    trackKind: item.snippet.trackKind,
    status: item.snippet.status,
    lastUpdated: item.snippet.lastUpdated,
    isDraft: item.snippet.isDraft,
  };
}

export async function listCaptionTracks(client: OAuth2Client, videoId: string): Promise<CaptionTrack[]> {
  assertVideoId(videoId);
  const response = await getYouTubeClient(client).captions.list(
    { part: ['snippet'], videoId },
    { timeout: CAPTIONS_LIST_TIMEOUT_MS },
  );
  const parsed = captionListSchema.safeParse(response.data);
  if (!parsed.success) {
    throw new Error(`captions.list returned an unexpected shape: ${z.prettifyError(parsed.error)}`);
  }
  return parsed.data.items.map((item) => toTrack(item, videoId));
}

export function pickAutoCaptionTrack(tracks: readonly CaptionTrack[]): CaptionTrack | null {
  return tracks.find((track) => track.trackKind === 'asr' && track.status === 'serving') ?? null;
}

export async function downloadCaptionTrack(
  client: OAuth2Client,
  trackId: string,
  format: CaptionFormat,
): Promise<string> {
  if (trackId === '') throw new Error('A caption track id is required');
  const response = await getYouTubeClient(client).captions.download(
    { id: trackId, tfmt: format },
    { responseType: 'text', timeout: CAPTIONS_DOWNLOAD_TIMEOUT_MS },
  );
  const parsed = z.string().safeParse(response.data);
  if (!parsed.success) throw new Error(`captions.download returned ${typeof response.data}, not caption text`);
  if (parsed.data.trim() === '') throw new Error(`captions.download returned an empty ${format} file for track ${trackId}`);
  return parsed.data;
}

function classifyCaptionError(error: unknown): CaptionFailure {
  if (isInsufficientScopeError(error)) return { kind: 'scope_missing' };
  const status = httpStatusOf(error);
  if (status === 403) return { kind: 'forbidden' };
  if (status === 404) return { kind: 'not_found' };
  throw error;
}

export async function probeAutoCaption(
  client: OAuth2Client,
  videoId: string,
  format: CaptionFormat,
): Promise<CaptionProbeResult> {
  assertVideoId(videoId);
  let tracks: CaptionTrack[];
  try {
    tracks = await listCaptionTracks(client, videoId);
  } catch (error) {
    return classifyCaptionError(error);
  }
  const track = pickAutoCaptionTrack(tracks);
  if (track === null) return { kind: 'not_ready', tracks };
  try {
    return { kind: 'ok', tracks, track, text: await downloadCaptionTrack(client, track.id, format) };
  } catch (error) {
    return classifyCaptionError(error);
  }
}
