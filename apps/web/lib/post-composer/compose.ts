import {
  PUBLISH_DESCRIPTION_MAX_LENGTH,
  PUBLISH_TITLE_MAX_LENGTH,
} from '@/lib/contracts/publish-limits';
import type { ScheduleMode } from '@/lib/contracts/schedule';
import {
  COMMENT_PROVIDERS,
  IMAGE_PROVIDERS,
  SOCIAL_PROVIDERS,
  TEXT_ONLY_PROVIDERS,
  isImageProvider,
  isSocialProvider,
  isTextOnlyProvider,
  providerAcceptsMediaKind,
  type SocialProvider,
} from '@/lib/contracts/providers';
import {
  MAX_IMAGE_UPLOAD_BYTES,
  MAX_VIDEO_UPLOAD_BYTES,
  isImageUploadContentType,
} from '@/lib/contracts/upload-types';
import {
  SCHEDULE_MAX_AHEAD_DAYS,
  SCHEDULE_MIN_ADVANCE_HOURS,
  validateScheduleWindow,
} from '@/lib/schedule-window';
import { isValidTimezone, parseZonedDateTime, utcToZonedInputValue } from '@/lib/timezone';

export const TITLE_MAX_LENGTH = PUBLISH_TITLE_MAX_LENGTH;
export const DESCRIPTION_MAX_LENGTH = PUBLISH_DESCRIPTION_MAX_LENGTH;

export type ComposerMediaKind = 'video' | 'image' | 'text';
export type ComposerMode = 'asap' | 'scheduled';
export type ComposerPrivacy = 'public' | 'unlisted' | 'private';
export type MediaContentType =
  | 'video/mp4'
  | 'video/quicktime'
  | 'image/jpeg'
  | 'image/png';

const MEDIA_CONTENT_TYPES: readonly MediaContentType[] = [
  'video/mp4',
  'video/quicktime',
  'image/jpeg',
  'image/png',
];

const EXTENSION_CONTENT_TYPES: Record<string, MediaContentType> = {
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
};

export type ComposerField =
  | 'media'
  | 'accounts'
  | 'persona'
  | 'title'
  | 'description'
  | 'tags'
  | 'firstComment'
  | 'board'
  | 'schedule';

type ComposerIssueKey =
  | 'composer.validationMedia'
  | 'composer.validationMediaType'
  | 'composer.validationMediaExpired'
  | 'composer.validationAccounts'
  | 'composer.validationPersona'
  | 'composer.validationPersonaAccounts'
  | 'composer.validationImageProviders'
  | 'composer.validationVideoProviders'
  | 'composer.validationTextProviders'
  | 'composer.validationMediaForTextOnly'
  | 'composer.validationTitle'
  | 'composer.validationTitleLong'
  | 'composer.validationDescription'
  | 'composer.validationDescriptionLong'
  | 'composer.validationTags'
  | 'composer.validationFirstComment'
  | 'composer.validationBoard'
  | 'composer.validationPinterestSingle'
  | 'composer.validationSchedule'
  | 'composer.validationTimezone';

export interface ComposerIssue {
  field: ComposerField;
  key: ComposerIssueKey;
  vars?: Record<string, string | number>;
}

export const MAX_CAROUSEL_IMAGES = 10;

export interface ComposerDraft {
  mediaKind: ComposerMediaKind | null;
  mediaCount: number;
  accounts: Partial<Record<SocialProvider, string[]>>;
  personaId: string | null;
  title: string;
  description: string;
  caption: string;
  tags: string;
  privacyStatus: ComposerPrivacy;
  firstComment: string;
  pinterestBoardId: string;
  mode: ComposerMode;
  publishAt: string;
  timezone: string;
}

export interface SubmissionPlan {
  mediaKind: ComposerMediaKind;
  mediaCount: number;
  mode: ComposerMode;
  providers: SocialProvider[];
  accounts: Record<string, string[]>;
  title: string;
  description: string;
  caption: string | null;
  tags: string[] | undefined;
  privacyStatus: string | undefined;
  firstComment: string | null;
  personaId: string;
  pinterestBoardId: string | null;
  schedule: { publishAt: string; timezone: string; scheduleMode: ScheduleMode } | null;
}

export type BuildSubmissionResult =
  | { ok: true; plan: SubmissionPlan }
  | { ok: false; issues: ComposerIssue[] };

export interface BuildSubmissionOptions {
  now: Date;
  boundAccounts: Record<SocialProvider, string[]> | null;
}

export function resolveMediaContentType(file: { type: string; name: string }): MediaContentType | null {
  if ((MEDIA_CONTENT_TYPES as readonly string[]).includes(file.type)) {
    return file.type as MediaContentType;
  }
  const dot = file.name.lastIndexOf('.');
  const extension = dot === -1 ? '' : file.name.slice(dot + 1).toLowerCase();
  return EXTENSION_CONTENT_TYPES[extension] ?? null;
}

export function mediaKindOf(contentType: MediaContentType): ComposerMediaKind {
  return isImageUploadContentType(contentType) ? 'image' : 'video';
}

export function mediaMaxBytes(contentType: MediaContentType): number {
  return mediaKindOf(contentType) === 'image' ? MAX_IMAGE_UPLOAD_BYTES : MAX_VIDEO_UPLOAD_BYTES;
}

interface PlannedMediaFile {
  contentType: MediaContentType;
  kind: 'video' | 'image';
}

export type FileSelectionPlan =
  | { kind: 'empty' }
  | { kind: 'unsupported' }
  | { kind: 'tooLarge'; limit: number }
  | { kind: 'video'; file: PlannedMediaFile }
  | { kind: 'images'; accepted: PlannedMediaFile[]; truncated: boolean }
  | { kind: 'full' };

export function planFileSelection(
  files: readonly { type: string; name: string; size: number }[],
  existingImageCount: number,
): FileSelectionPlan {
  const planned: PlannedMediaFile[] = [];
  for (const file of files) {
    const contentType = resolveMediaContentType(file);
    if (contentType === null) return { kind: 'unsupported' };
    const limit = mediaMaxBytes(contentType);
    if (file.size > limit) return { kind: 'tooLarge', limit };
    planned.push({ contentType, kind: isImageUploadContentType(contentType) ? 'image' : 'video' });
  }
  const [first] = planned;
  if (first === undefined) return { kind: 'empty' };
  if (planned.length > 1 && planned.some((item) => item.kind === 'video')) {
    return { kind: 'unsupported' };
  }
  if (first.kind === 'video') return { kind: 'video', file: first };
  const room = Math.max(0, MAX_CAROUSEL_IMAGES - existingImageCount);
  const accepted = planned.slice(0, room);
  if (accepted.length === 0) return { kind: 'full' };
  return { kind: 'images', accepted, truncated: accepted.length < planned.length };
}

export function providersForMedia(kind: ComposerMediaKind | null): readonly SocialProvider[] {
  if (kind === null) return SOCIAL_PROVIDERS;
  return SOCIAL_PROVIDERS.filter((provider) => providerAcceptsMediaKind(provider, kind));
}

function mediaCanPublishTo(provider: string, kind: ComposerMediaKind): boolean {
  return isSocialProvider(provider) && providerAcceptsMediaKind(provider, kind);
}

export function selectedProviders(
  accounts: Partial<Record<SocialProvider, string[]>>,
): SocialProvider[] {
  return SOCIAL_PROVIDERS.filter((provider) => (accounts[provider]?.length ?? 0) > 0);
}

export function parseTags(raw: string): string[] {
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const part of raw.split(/[,\n]/)) {
    const tag = part.trim();
    if (tag === '' || seen.has(tag)) continue;
    seen.add(tag);
    tags.push(tag);
  }
  return tags;
}

export function createDraft(timezone: string): ComposerDraft {
  return {
    mediaKind: null,
    mediaCount: 0,
    accounts: {},
    personaId: null,
    title: '',
    description: '',
    caption: '',
    tags: '',
    privacyStatus: 'public',
    firstComment: '',
    pinterestBoardId: '',
    mode: 'scheduled',
    publishAt: '',
    timezone,
  };
}

export function defaultPublishAt(now: Date, timezone: string): string {  const target = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  return utcToZonedInputValue(target.toISOString(), timezone)?.slice(0, 16) ?? '';
}

export function publishAtBounds(now: Date, timezone: string): { min: string; max: string } {
  const min = new Date(now.getTime() + SCHEDULE_MIN_ADVANCE_HOURS * 60 * 60 * 1000);
  const max = new Date(now.getTime() + SCHEDULE_MAX_AHEAD_DAYS * 24 * 60 * 60 * 1000);
  return {
    min: utcToZonedInputValue(min.toISOString(), timezone)?.slice(0, 16) ?? '',
    max: utcToZonedInputValue(max.toISOString(), timezone)?.slice(0, 16) ?? '',
  };
}

export function browserTimezone(): string {
  try {
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return timezone === undefined || timezone === '' ? 'UTC' : timezone;
  } catch {
    return 'UTC';
  }
}

export const TIMEZONES: readonly string[] = (() => {
  try {
    const zones = Intl.supportedValuesOf('timeZone');
    return zones.includes('UTC') ? zones : ['UTC', ...zones];
  } catch {
    return ['UTC'];
  }
})();

function collectVideoProviderIssues(
  issues: ComposerIssue[],
  draft: ComposerDraft,
  providers: readonly SocialProvider[],
): void {
  if (draft.mediaKind !== 'video') return;
  const rejecting = providers.filter((provider) => !mediaCanPublishTo(provider, 'video'));
  if (rejecting.length === 0) return;
  issues.push({
    field: 'accounts',
    key: 'composer.validationVideoProviders',
    vars: { providers: rejecting.join(', ') },
  });
}

function collectFirstCommentIssue(
  issues: ComposerIssue[],
  providers: readonly SocialProvider[],
  draft: ComposerDraft,
): void {
  const needsOne = providers.some((provider) => (COMMENT_PROVIDERS as readonly string[]).includes(provider));
  if (needsOne && draft.firstComment.trim() === '') {
    issues.push({ field: 'firstComment', key: 'composer.validationFirstComment' });
  }
}

function effectiveAccounts(
  draft: ComposerDraft,
  bound: Record<SocialProvider, string[]> | null,
): Partial<Record<SocialProvider, string[]>> {
  const effective: Partial<Record<SocialProvider, string[]>> = {};
  for (const provider of SOCIAL_PROVIDERS) {
    const ids = draft.accounts[provider] ?? [];
    const allowed = bound === null ? ids : ids.filter((id) => bound[provider].includes(id));
    if (allowed.length > 0) effective[provider] = allowed;
  }
  return effective;
}

function countBoundAccounts(bound: Record<SocialProvider, string[]>): number {
  let total = 0;
  for (const provider of SOCIAL_PROVIDERS) total += bound[provider].length;
  return total;
}

function collectPersonaIssues(
  issues: ComposerIssue[],
  draft: ComposerDraft,
  bound: Record<SocialProvider, string[]> | null,
): void {
  if (draft.personaId === null || draft.personaId.trim() === '') {
    issues.push({ field: 'persona', key: 'composer.validationPersona' });
  }
  if (bound !== null && countBoundAccounts(bound) === 0) {
    issues.push({ field: 'persona', key: 'composer.validationPersonaAccounts' });
  }
}

function collectMediaProviderIssues(
  issues: ComposerIssue[],
  mediaKind: ComposerMediaKind | null,
  providers: readonly SocialProvider[],
): void {
  if (providers.length === 0 && mediaKind !== null) {
    issues.push({ field: 'accounts', key: 'composer.validationAccounts' });
  }
  if (mediaKind === 'image' && providers.some((provider) => !isImageProvider(provider))) {
    issues.push({
      field: 'accounts',
      key: 'composer.validationImageProviders',
      vars: { providers: IMAGE_PROVIDERS.join(', ') },
    });
  }
  if (mediaKind === 'text' && providers.some((provider) => !isTextOnlyProvider(provider))) {
    issues.push({
      field: 'accounts',
      key: 'composer.validationTextProviders',
      vars: { providers: TEXT_ONLY_PROVIDERS.join(', ') },
    });
  }
  if (mediaKind !== null && mediaKind !== 'text' && providers.some((provider) => isTextOnlyProvider(provider))) {
    issues.push({
      field: 'accounts',
      key: 'composer.validationMediaForTextOnly',
      vars: { providers: TEXT_ONLY_PROVIDERS.join(', ') },
    });
  }
}

function resolveSchedule(
  draft: ComposerDraft,
  issues: ComposerIssue[],
  now: Date,
): { publishAt: string; timezone: string; scheduleMode: ScheduleMode } | null {
  if (draft.mode !== 'scheduled') return null;
  if (!isValidTimezone(draft.timezone)) {
    issues.push({ field: 'schedule', key: 'composer.validationTimezone' });
    return null;
  }
  const at = parseZonedDateTime(draft.publishAt, draft.timezone);
  if (at === null || !validateScheduleWindow(at, now).ok) {
    issues.push({
      field: 'schedule',
      key: 'composer.validationSchedule',
      vars: { min: SCHEDULE_MIN_ADVANCE_HOURS, max: SCHEDULE_MAX_AHEAD_DAYS },
    });
    return null;
  }
  return { publishAt: draft.publishAt.trim(), timezone: draft.timezone, scheduleMode: 'site' };
}

function planMediaCount(draft: ComposerDraft): number {
  if (draft.mediaKind !== 'image') return draft.mediaCount;
  return Math.min(Math.max(draft.mediaCount, 1), MAX_CAROUSEL_IMAGES);
}

export function missingSubmissionIssues(
  draft: ComposerDraft,
  options: BuildSubmissionOptions,
): ComposerIssue[] {
  const result = buildSubmission(draft, options);
  return result.ok ? [] : result.issues;
}

export function buildSubmission(
  draft: ComposerDraft,
  options: BuildSubmissionOptions,
): BuildSubmissionResult {
  const issues: ComposerIssue[] = [];
  const title = draft.title.trim();
  const description = draft.description.trim();
  const caption = draft.caption.trim();
  const tags = parseTags(draft.tags);

  if (draft.mediaKind === null) {
    issues.push({ field: 'media', key: 'composer.validationMedia' });
  }

  const bound = options.boundAccounts;
  collectPersonaIssues(issues, draft, bound);
  const accounts = effectiveAccounts(draft, bound);
  const providers = selectedProviders(accounts);

  collectMediaProviderIssues(issues, draft.mediaKind, providers);
  collectVideoProviderIssues(issues, draft, providers);

  if (title === '') {
    issues.push({ field: 'title', key: 'composer.validationTitle' });
  } else if (title.length > TITLE_MAX_LENGTH) {
    issues.push({
      field: 'title',
      key: 'composer.validationTitleLong',
      vars: { count: TITLE_MAX_LENGTH },
    });
  }
  if (description === '') {
    issues.push({ field: 'description', key: 'composer.validationDescription' });
  } else if (description.length > DESCRIPTION_MAX_LENGTH) {
    issues.push({
      field: 'description',
      key: 'composer.validationDescriptionLong',
      vars: { count: DESCRIPTION_MAX_LENGTH },
    });
  }

  collectFirstCommentIssue(issues, providers, draft);

  if (draft.mode === 'asap' && providers.includes('youtube') && tags.length === 0) {
    issues.push({ field: 'tags', key: 'composer.validationTags' });
  }

  const pinterestCount = accounts.pinterest?.length ?? 0;
  if (pinterestCount > 1) {
    issues.push({ field: 'board', key: 'composer.validationPinterestSingle' });
  }
  const boardId = draft.pinterestBoardId.trim();
  if (pinterestCount > 0 && boardId === '') {
    issues.push({ field: 'board', key: 'composer.validationBoard' });
  }

  const schedule = resolveSchedule(draft, issues, options.now);

  if (issues.length > 0) return { ok: false, issues };

  if (draft.mediaKind === null) return { ok: false, issues };

  const mediaCount = planMediaCount(draft);

  return {
    ok: true,
    plan: {
      mediaKind: draft.mediaKind,
      mediaCount,
      mode: draft.mode,
      providers,
      accounts,
      title,
      description,
      caption: draft.mode === 'asap' && caption !== '' ? caption : null,
      tags: draft.mode === 'asap' && tags.length > 0 ? tags : undefined,
      privacyStatus:
        draft.mode === 'asap' && providers.includes('youtube') ? draft.privacyStatus : undefined,
      firstComment: draft.firstComment.trim() === '' ? null : draft.firstComment.trim(),
      personaId: draft.personaId === null ? '' : draft.personaId.trim(),
      pinterestBoardId: pinterestCount > 0 ? boardId : null,
      schedule,
    },
  };
}
