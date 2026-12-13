import { MAX_VIDEO_UPLOAD_BYTES, MAX_VIDEO_UPLOAD_MB } from './contracts/videos.js';

export const MAX_PERSONA_PHOTO_BYTES = 10 * 1024 * 1024;
export const MAX_PERSONA_PHOTO_MB = MAX_PERSONA_PHOTO_BYTES / (1024 * 1024);

export const MAX_PUBLISH_IMAGE_BYTES = 8 * 1024 * 1024;
export const MAX_PUBLISH_IMAGE_MB = MAX_PUBLISH_IMAGE_BYTES / (1024 * 1024);

export { MAX_VIDEO_UPLOAD_BYTES as MAX_UPLOAD_VIDEO_BYTES, MAX_VIDEO_UPLOAD_MB as MAX_UPLOAD_VIDEO_MB };

/** Rows and coverage items that insights post_metrics returns when the caller sets no limit. */
export const METRICS_ROWS_DEFAULT = 50;
/** The most rows the metrics API returns; the limit above it asks for less, never for more. */
export const METRICS_ROWS_MAX = 500;
export const METRICS_COVERAGE_DEFAULT = 50;

export {
  METRICS_FILTER_MAX_LENGTH,
  METRICS_NONE,
  METRICS_WINDOWS,
  YOUTUBE_VIDEO_ID,
} from './contracts/metrics.js';
export { SOCIAL_PROVIDERS as METRICS_PROVIDERS } from './contracts/providers.js';
