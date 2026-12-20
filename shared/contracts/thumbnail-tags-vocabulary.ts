export const THUMBNAIL_FACES = ['real_person', 'persona', 'none'] as const;
export const THUMBNAIL_EXPRESSIONS = ['neutral', 'happy', 'surprised', 'angry', 'sad', 'none'] as const;
export const THUMBNAIL_TEXT_LENGTHS = ['none', 'short', 'long'] as const;
export const THUMBNAIL_BACKGROUNDS = ['dark', 'light', 'red', 'yellow', 'green', 'blue', 'mixed'] as const;
export const THUMBNAIL_TAG_FLAGS = ['arrow', 'xMark', 'circle'] as const;
export const THUMBNAIL_TAG_SOURCES = ['agent', 'owner'] as const;
export const THUMBNAIL_TAG_KEYS = ['face', 'expression', 'text', ...THUMBNAIL_TAG_FLAGS, 'background'] as const;

export type ThumbnailTagFlag = (typeof THUMBNAIL_TAG_FLAGS)[number];
export type ThumbnailTagSource = (typeof THUMBNAIL_TAG_SOURCES)[number];

export const THUMBNAIL_TAGS_RULE = 'expression must be none when face is none, and set when there is a face';

export const THUMBNAIL_TAGS_PROVIDER = 'youtube';
export const THUMBNAIL_TAGS_YOUTUBE_ONLY = 'thumbnail tags apply only to a post that publishes to YouTube';

export function isThumbnailTaggable(targetProviders: readonly string[], outcomeProviders: readonly string[]): boolean {
  return targetProviders.includes(THUMBNAIL_TAGS_PROVIDER) || outcomeProviders.includes(THUMBNAIL_TAGS_PROVIDER);
}
