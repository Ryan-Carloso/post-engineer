import { youtubeVideoId, type MetricsTarget } from '@/lib/metrics/post-metrics';
import { isYouTubeVideoId } from '@/lib/youtube-captions';

const VIDEO_ID = '[A-Za-z0-9_-]{11}';
const QUERY_TEXT = '[A-Za-z0-9_.~%=&+-]*';
const PARAM_NOT_V = '(v[A-Za-z0-9_]+|[A-Za-uw-z_][A-Za-z0-9_]*)=[A-Za-z0-9_.~%+-]*';

export const CAPTION_VIDEO_URL_PATTERN = [
  String.raw`^https?://(www\.|m\.)?(`,
  String.raw`youtube\.com/watch\?(${PARAM_NOT_V}&)*v=${VIDEO_ID}(&${QUERY_TEXT})?`,
  String.raw`|youtube\.com/shorts/${VIDEO_ID}(\?${PARAM_NOT_V}(&${PARAM_NOT_V})*)?`,
  String.raw`|youtu\.be/${VIDEO_ID}(\?${QUERY_TEXT})?`,
  String.raw`)(#${QUERY_TEXT})?$`,
].join('');

const CAPTION_VIDEO_URL = new RegExp(CAPTION_VIDEO_URL_PATTERN);

export function isCaptionVideoUrl(url: string): boolean {
  return CAPTION_VIDEO_URL.test(url);
}

export function captionTarget(outcomes: unknown[]): MetricsTarget | null {
  for (const outcome of outcomes) {
    if (typeof outcome !== 'object' || outcome === null) continue;
    const record = outcome as Record<string, unknown>;
    if (record.provider !== 'youtube' || record.status === 'failed') continue;
    const { accountId, videoUrl } = record;
    if (typeof accountId !== 'string' || accountId === '') continue;
    if (typeof videoUrl !== 'string' || !isCaptionVideoUrl(videoUrl)) continue;
    const videoId = youtubeVideoId(videoUrl);
    return videoId !== null && isYouTubeVideoId(videoId) ? { provider: 'youtube', accountId, externalId: videoId } : null;
  }
  return null;
}
