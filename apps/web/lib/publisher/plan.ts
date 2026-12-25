import type { SupabaseClient } from '@supabase/supabase-js';
import { PUBLISH_ACCOUNT_FIELDS, SOCIAL_PROVIDERS, isSocialProvider, isTextOnlyProvider, mediaKindForContentType, providerAcceptsMediaKind, type MediaKind, type ProviderMediaKind, type SocialProvider } from '@/lib/contracts/providers';
import { MAX_IMAGE_UPLOAD_BYTES, MAX_VIDEO_UPLOAD_BYTES, UPLOAD_CONTENT_TYPES, isImageUploadContentType } from '@/lib/contracts/videos';
import { accountLimitKey, accountPublishLimitsOf, loadAccountPublishLimits, type AccountPublishLimits } from '@/lib/publisher/account-limits';
import { truncateBlueskyCaption } from '@/lib/bluesky';
import { FACEBOOK_TEXT_MAX_CHARS } from '@/lib/facebook';
import { PINTEREST_DESCRIPTION_MAX_CHARS, PINTEREST_TITLE_MAX_CHARS } from '@/lib/pinterest';
import { RUMBLE_TITLE_MAX_LENGTH } from '@/lib/rumble';
import { TELEGRAM_CAPTION_MAX_LENGTH } from '@/lib/telegram';
import { HASHNODE_TITLE_MAX_CHARS, HASHNODE_CONTENT_MAX_CHARS } from '@/lib/hashnode-limits';
import { TUMBLR_TEXT_MAX_CHARS } from '@/lib/tumblr';
import { THREADS_TEXT_MAX_CHARS } from '@/lib/threads';
import { truncateChars, youtubePublishOptions, type YoutubePublishOptions } from '@/lib/publisher/text';
import { mastodonTextFits, type MastodonTextLimits } from '@/lib/mastodon-text';
import { AccountNotBoundError, PublishPlanError, fieldForPlanError } from '@/lib/publisher/publish-errors';
import type { PublishSchedule } from '@/lib/publisher/types';

export { AccountNotBoundError, PublishPlanError, fieldForPlanError };

const YOUTUBE_TITLE_MAX_CHARS = 100;
const INSTAGRAM_CAPTION_MAX_CHARS = 2200;
const LINKEDIN_CAPTION_MAX_CHARS = 3000;
const FANVUE_TITLE_MAX_CHARS = 100;
const FANVUE_DESCRIPTION_MAX_CHARS = 800;

type PlanField = [name: string, value: string];

export interface ProviderPlan {
  provider: SocialProvider;
  fields: PlanField[];
  accountIds: string[];
}

export interface PublishPlanMedia {
  kind: ProviderMediaKind | null;
  contentType?: string | null;
  sizeBytes?: number | null;
}

interface PlanContext {
  title: string;
  copy: string;
  schedule: PublishSchedule;
  accountIds: string[];
  youtube: YoutubePublishOptions;
  mastodonLimits: Record<string, MastodonTextLimits>;
  media: PublishPlanMedia | null;
  accountLimits: Readonly<Record<string, AccountPublishLimits>>;
}

interface YoutubeChoice {
  tags?: readonly string[] | null;
  privacy?: string | null;
}

export interface PublishPlanOptions extends YoutubeChoice {
  accountLimits?: Readonly<Record<string, AccountPublishLimits>>;
  media?: PublishPlanMedia | null;
}

export interface PublishMediaChoice {
  kind: MediaKind | 'text' | null;
  contentType?: string | null;
}

export function publishMediaChoice(
  mediaKind: string | null | undefined,
  contentType: string | null | undefined,
): PublishMediaChoice | null {
  if (mediaKind === 'text') return { kind: 'text', contentType: null };
  if (mediaKind === 'image') return { kind: 'image', contentType: contentType ?? 'image/jpeg' };
  if (mediaKind === 'upload' && typeof contentType === 'string' && contentType !== '') {
    const kind = mediaKindForContentType(contentType);
    if (kind === null) throw new PublishPlanError(`unsupported media type: ${contentType}`);
    return { kind, contentType };
  }
  return null;
}

interface ProviderSpec {
  fields: (ctx: PlanContext) => PlanField[];
  validate: (ctx: PlanContext) => void;
}

function aiLabelField(ctx: PlanContext): PlanField {
  return ['aiLabel', ctx.schedule.aiLabel ? 'true' : 'false'];
}

function ensure(condition: boolean, message: string): void {
  if (!condition) throw new PublishPlanError(message);
}

function validateAccounts(provider: string, ctx: PlanContext): void {
  ensure(ctx.accountIds.length > 0, `${provider} publish requires at least one account id`);
}

function productMediaLimit(kind: ProviderMediaKind): number {
  return kind === 'image' ? MAX_IMAGE_UPLOAD_BYTES : MAX_VIDEO_UPLOAD_BYTES;
}

function validateMediaContentType(provider: string, media: PublishPlanMedia): ProviderMediaKind {
  const trimmedContentType = media.contentType?.trim();
  const contentType = trimmedContentType === undefined ? '' : trimmedContentType;
  if (contentType !== '' && !(UPLOAD_CONTENT_TYPES as readonly string[]).includes(contentType)) {
    throw new PublishPlanError(`${provider} publish media content type is not supported: ${contentType}`);
  }
  if (media.kind === 'text') {
    if (contentType !== '') {
      throw new PublishPlanError(`${provider} publish text media must not carry a media content type`);
    }
    return 'text';
  }
  if (contentType !== '') {
    const fromType: ProviderMediaKind = isImageUploadContentType(contentType) ? 'image' : 'video';
    if (media.kind !== null && media.kind !== fromType) {
      throw new PublishPlanError(`${provider} publish media content type does not match its media kind`);
    }
    return fromType;
  }
  if (media.kind === null) {
    throw new PublishPlanError(`${provider} publish media is missing its kind or content type`);
  }
  return media.kind;
}

function validateProviderMedia(provider: SocialProvider, ctx: PlanContext): void {
  const media = ctx.media;
  if (media === null) return;
  const kind = validateMediaContentType(provider, media);
  if (kind === 'text' && !isTextOnlyProvider(provider)) {
    throw new PublishPlanError(`${provider} cannot publish text media: choose a different media or provider`);
  }
  if (!providerAcceptsMediaKind(provider, kind)) {
    const contentTypeNote = media.contentType ? ` (${media.contentType})` : '';
    throw new PublishPlanError(
      `${provider} cannot publish ${kind} media${contentTypeNote}: choose a different media or provider`,
    );
  }
  if (media.sizeBytes === undefined || media.sizeBytes === null) return;
  if (!Number.isFinite(media.sizeBytes) || media.sizeBytes <= 0) {
    throw new PublishPlanError(`${provider} publish media size is invalid`);
  }
  if (media.sizeBytes > productMediaLimit(kind)) {
    const limitMb = productMediaLimit(kind) / (1024 * 1024);
    throw new PublishPlanError(`${provider} publish ${kind} media exceeds the ${limitMb} MB product limit`);
  }
}

function providerTextOf(fields: readonly PlanField[]): string {
  for (const [name, value] of fields) {
    if (name === 'caption' || name === 'description') return value;
  }
  return '';
}

function validateAccountLimits(provider: SocialProvider, ctx: PlanContext, fields: readonly PlanField[]): void {
  const mediaKind = ctx.media === null ? null : validateMediaContentType(provider, ctx.media);
  const text = providerTextOf(fields);
  for (const accountId of new Set(ctx.accountIds)) {
    const limits = ctx.accountLimits[accountLimitKey(provider, accountId)] ?? accountPublishLimitsOf(null);
    if (limits.maxTextChars !== null && text.length > limits.maxTextChars) {
      throw new PublishPlanError(
        `${provider} publish text exceeds the ${limits.maxTextChars}-character limit for account ${accountId}`,
      );
    }
    if (ctx.media === null || ctx.media.sizeBytes === undefined || ctx.media.sizeBytes === null || mediaKind === null || mediaKind === 'text') continue;
    const accountLimit = mediaKind === 'image' ? limits.maxImageBytes : limits.maxVideoBytes;
    const limit = Math.min(accountLimit, productMediaLimit(mediaKind));
    if (ctx.media.sizeBytes > limit) {
      const limitMb = limit / (1024 * 1024);
      throw new PublishPlanError(
        `${provider} publish ${mediaKind} media exceeds the ${limitMb} MB limit for account ${accountId}`,
      );
    }
  }
}

function accountsSpec(provider: string, fields: (ctx: PlanContext) => PlanField[]): ProviderSpec {
  return { fields, validate: (ctx) => validateAccounts(provider, ctx) };
}

const PROVIDER_SPECS: Record<SocialProvider, ProviderSpec> = {
  youtube: {
    fields: (ctx) => [
      ['title', truncateChars(ctx.title, YOUTUBE_TITLE_MAX_CHARS)],
      ['description', ctx.copy],
      ['privacyStatus', ctx.youtube.privacyStatus],
      aiLabelField(ctx),
      ['tags', ctx.youtube.tags.join(',')],
    ],
    validate: (ctx) => {
      validateAccounts('youtube', ctx);
      ensure(truncateChars(ctx.title, YOUTUBE_TITLE_MAX_CHARS).trim() !== '', 'youtube publish requires a non-empty title');
      ensure(ctx.youtube.tags.length > 0, 'youtube publish requires at least one tag');
    },
  },
  instagram: accountsSpec('instagram', (ctx) => [['caption', truncateChars(ctx.copy, INSTAGRAM_CAPTION_MAX_CHARS)], aiLabelField(ctx)]),
  bluesky: accountsSpec('bluesky', (ctx) => [['caption', truncateBlueskyCaption(ctx.copy)]]),
  linkedin: accountsSpec('linkedin', (ctx) => [['caption', truncateChars(ctx.copy, LINKEDIN_CAPTION_MAX_CHARS)]]),
  threads: accountsSpec('threads', (ctx) => [['caption', truncateChars(ctx.copy, THREADS_TEXT_MAX_CHARS)], aiLabelField(ctx)]),
  facebook: accountsSpec('facebook', (ctx) => [['caption', truncateChars(ctx.copy, FACEBOOK_TEXT_MAX_CHARS)], aiLabelField(ctx)]),
  pinterest: {
    fields: (ctx) => [
      ['title', truncateChars(ctx.title, PINTEREST_TITLE_MAX_CHARS)],
      ['description', truncateChars(ctx.copy, PINTEREST_DESCRIPTION_MAX_CHARS)],
      ['boardId', ctx.schedule.pinterestBoardId ?? ''],
      aiLabelField(ctx),
    ],
    validate: (ctx) => {
      validateAccounts('pinterest', ctx);
      ensure((ctx.schedule.pinterestBoardId ?? '').trim() !== '', 'pinterest publish requires a board id');
    },
  },
  '3speak': accountsSpec('3speak', (ctx) => [['caption', ctx.copy]]),
  rumble: {
    fields: (ctx) => [
      ['title', truncateChars(ctx.title, RUMBLE_TITLE_MAX_LENGTH)],
      ['description', ctx.copy],
    ],
    validate: (ctx) => {
      validateAccounts('rumble', ctx);
      ensure(truncateChars(ctx.title, RUMBLE_TITLE_MAX_LENGTH).trim() !== '', 'rumble publish requires a non-empty title');
    },
  },
  fanvue: {
    fields: (ctx) => [
      ['title', truncateChars(ctx.title, FANVUE_TITLE_MAX_CHARS)],
      ['description', truncateChars(ctx.copy, FANVUE_DESCRIPTION_MAX_CHARS)],
    ],
    validate: (ctx) => {
      validateAccounts('fanvue', ctx);
      ensure(truncateChars(ctx.title, FANVUE_TITLE_MAX_CHARS).trim() !== '', 'fanvue publish requires a non-empty title');
    },
  },
  telegram: accountsSpec('telegram', (ctx) => [['caption', truncateChars(ctx.copy, TELEGRAM_CAPTION_MAX_LENGTH)]]),
  tumblr: {
    fields: (ctx) => [['caption', ctx.copy]],
    validate: (ctx) => {
      validateAccounts('tumblr', ctx);
      ensure(ctx.copy.length <= TUMBLR_TEXT_MAX_CHARS, `tumblr publish text exceeds the ${TUMBLR_TEXT_MAX_CHARS}-character limit`);
    },
  },
  ghost: {
    fields: (ctx) => [
      ['title', ctx.title],
      ['description', ctx.copy],
    ],
    validate: (ctx) => {
      validateAccounts('ghost', ctx);
      ensure(ctx.title.trim() !== '', 'ghost publish requires a non-empty title');
      ensure(ctx.copy.trim() !== '', 'ghost publish requires a non-empty description');
    },
  },
  wordpress: {
    fields: (ctx) => [
      ['title', ctx.title],
      ['description', ctx.copy],
    ],
    validate: (ctx) => {
      validateAccounts('wordpress', ctx);
      ensure(ctx.title.trim() !== '', 'wordpress publish requires a non-empty title');
    },
  },
  blogger: {
    fields: (ctx) => [
      ['title', ctx.title.trim()],
      ['description', ctx.copy],
    ],
    validate: (ctx) => {
      validateAccounts('blogger', ctx);
      ensure(ctx.title.trim() !== '', 'blogger publish requires a non-empty title');
    },
  },
  mastodon: {
    fields: (ctx) => [['caption', ctx.copy]],
    validate: (ctx) => {
      validateAccounts('mastodon', ctx);
      for (const accountId of ctx.accountIds) {
        const limits = ctx.mastodonLimits[accountId];
        if (limits === undefined) {
          throw new PublishPlanError(`mastodon publish limits are unavailable for account ${accountId}`);
        }
        ensure(
          mastodonTextFits(ctx.copy, limits),
          `mastodon publish description exceeds the ${limits.maxCharacters}-character limit for account ${accountId}`,
        );
      }
    },
  },
  devto: {
    fields: (ctx) => [
      ['title', ctx.title.trim()],
      ['description', ctx.copy],
    ],
    validate: (ctx) => {
      validateAccounts('devto', ctx);
      ensure(ctx.title.trim() !== '', 'devto publish requires a non-empty title');
    },
  },
  hashnode: {
    fields: (ctx) => [
      ['title', ctx.title],
      ['contentMarkdown', ctx.copy],
    ],
    validate: (ctx) => {
      validateAccounts('hashnode', ctx);
      ensure(ctx.title.trim() !== '', 'hashnode publish requires a non-empty title');
      ensure(ctx.title.length <= HASHNODE_TITLE_MAX_CHARS, `hashnode publish title exceeds the ${HASHNODE_TITLE_MAX_CHARS}-character limit`);
      ensure(ctx.copy.length <= HASHNODE_CONTENT_MAX_CHARS, `hashnode publish text exceeds the ${HASHNODE_CONTENT_MAX_CHARS}-character limit`);
    },
  },
};

export function buildProviderPlan(
  provider: string,
  title: string,
  schedule: PublishSchedule,
  description: string,
  onlyAccounts: readonly string[] | null = null,
  youtube: PublishPlanOptions = {},
  media: PublishMediaChoice | null = null,
  mastodonLimits: Record<string, MastodonTextLimits> = {},
): ProviderPlan {
  const copy = description.trim();
  if (copy === '') throw new PublishPlanError('slot has no video description: the agent must send one');
  if (!isSocialProvider(provider)) throw new PublishPlanError(`unsupported schedule provider: ${provider}`);
  const real = onlyAccounts === null ? [] : onlyAccounts.filter((id) => id !== '');
  const accountIds = real.length > 0 ? real : schedule.accountIds[provider];
  const ctx: PlanContext = {
    title,
    copy,
    schedule,
    accountIds,
    youtube: youtubePublishOptions(title, youtube.tags, youtube.privacy),
    mastodonLimits,
    media: youtube.media ?? media,
    accountLimits: youtube.accountLimits ?? {},
  };
  const spec = PROVIDER_SPECS[provider];
  spec.validate(ctx);
  validateProviderMedia(provider, ctx);
  const fields = spec.fields(ctx);
  validateAccountLimits(provider, ctx, fields);
  return {
    provider,
    fields: [...fields, ...accountIds.map((id): PlanField => [PUBLISH_ACCOUNT_FIELDS[provider], id])],
    accountIds,
  };
}

export function validateProviderBindings(
  schedule: PublishSchedule,
  title: string,
  description: string,
  boundAccounts: Record<string, string[]> | null,
  youtube: PublishPlanOptions = {},
  media: PublishMediaChoice | null = null,
  mastodonLimits: Record<string, MastodonTextLimits> = {},
): void {
  if (schedule.providers.length === 0) throw new PublishPlanError('at least one publish provider is required');
  for (const provider of schedule.providers) {
    if (!(SOCIAL_PROVIDERS as readonly string[]).includes(provider)) {
      throw new PublishPlanError(`unsupported publish provider: ${provider}`);
    }
    const plan = buildProviderPlan(provider, title, schedule, description, null, youtube, media, mastodonLimits);
    if (boundAccounts === null) continue;
    const bound = boundAccounts[provider] ?? [];
    for (const accountId of plan.accountIds) {
      if (!bound.includes(accountId)) {
        throw new AccountNotBoundError(
          `account ${accountId} is not bound to persona ${schedule.personaId ?? ''}: ` +
            'bind it to the persona or remove it from the schedule',
        );
      }
    }
  }
}

export function validatePublishPlan(
  schedule: PublishSchedule,
  title: string,
  description: string,
  boundAccounts: Record<string, string[]> | null,
  youtube: PublishPlanOptions = {},
  media: PublishMediaChoice | null = null,
  mastodonLimits: Record<string, MastodonTextLimits> = {},
): void {
  validateProviderBindings(schedule, title, description, boundAccounts, youtube, media, mastodonLimits);
}

export async function loadPlanAccountLimits(
  supabase: SupabaseClient,
  userId: string,
  schedule: Pick<PublishSchedule, 'providers' | 'accountIds'>,
): Promise<Record<string, AccountPublishLimits>> {
  const loads = await Promise.allSettled(
    schedule.providers.map(async (provider) => {
      if (!isSocialProvider(provider) || provider === 'mastodon') return [];
      const ids = schedule.accountIds[provider];
      if (ids === undefined || ids === null || ids.length === 0) return [];
      const loaded = await loadAccountPublishLimits({ supabase, userId, provider, accountIds: ids });
      return Object.entries(loaded).map(([accountId, value]) => ({ key: accountLimitKey(provider, accountId), value }));
    }),
  );
  const limits: Record<string, AccountPublishLimits> = {};
  for (const load of loads) {
    if (load.status === 'rejected') throw load.reason;
    for (const { key, value } of load.value) limits[key] = value;
  }
  return limits;
}
