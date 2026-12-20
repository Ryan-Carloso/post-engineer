import type { TranslationKey } from '@/lib/i18n';
import type { ThumbnailTagFlag, ThumbnailTags } from '@/lib/contracts/thumbnail-tags';

export const FACE_LABELS: Record<ThumbnailTags['face'], TranslationKey> = {
  real_person: 'posts.thumbnailFaceRealPerson',
  persona: 'posts.thumbnailFacePersona',
  none: 'posts.thumbnailFaceNone',
};

export const EXPRESSION_LABELS: Record<ThumbnailTags['expression'], TranslationKey> = {
  neutral: 'posts.thumbnailExpressionNeutral',
  happy: 'posts.thumbnailExpressionHappy',
  surprised: 'posts.thumbnailExpressionSurprised',
  angry: 'posts.thumbnailExpressionAngry',
  sad: 'posts.thumbnailExpressionSad',
  none: 'posts.thumbnailExpressionNone',
};

export const TEXT_LABELS: Record<ThumbnailTags['text'], TranslationKey> = {
  none: 'posts.thumbnailTextNone',
  short: 'posts.thumbnailTextShort',
  long: 'posts.thumbnailTextLong',
};

export const BACKGROUND_LABELS: Record<ThumbnailTags['background'], TranslationKey> = {
  dark: 'posts.thumbnailBackgroundDark',
  light: 'posts.thumbnailBackgroundLight',
  red: 'posts.thumbnailBackgroundRed',
  yellow: 'posts.thumbnailBackgroundYellow',
  green: 'posts.thumbnailBackgroundGreen',
  blue: 'posts.thumbnailBackgroundBlue',
  mixed: 'posts.thumbnailBackgroundMixed',
};

export const FLAG_LABELS: Record<ThumbnailTagFlag, TranslationKey> = {
  arrow: 'posts.thumbnailTagArrow',
  xMark: 'posts.thumbnailTagXMark',
  circle: 'posts.thumbnailTagCircle',
};
