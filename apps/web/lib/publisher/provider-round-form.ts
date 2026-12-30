import { META_PROVIDERS, RESUMABLE_UPLOAD_PROVIDERS, isSocialProvider, isTextOnlyProvider, providerMaxMediaItems, providerSupportsMultipleImages } from '@/lib/contracts/providers';
import { THUMBNAIL_FIELD } from '@/lib/contracts/thumbnail';
import { appendFirstComment } from '@/lib/first-comment/form-field';
import type { ProviderPlan } from '@/lib/publisher/plan';
import type { AccountOutcome, PublishSlot } from '@/lib/publisher/types';
import type { SlotMedia } from '@/lib/publisher/publish-accounts';
import { parsePendingRemote, PUBLISH_PROCESSING_CODE } from '@/lib/upload/remote-work';

export const URL_INGEST_PROVIDERS: ReadonlySet<string> = new Set(META_PROVIDERS);

export function providerOrder(providers: string[], budgeted: boolean): string[] {
  if (!budgeted) return providers;
  const long = (provider: string): boolean => (RESUMABLE_UPLOAD_PROVIDERS as readonly string[]).includes(provider);
  return [...providers.filter((p) => !long(p)), ...providers.filter(long)];
}

export function accountIdsFor(provider: string, slot: PublishSlot): string[] {
  const ids = isSocialProvider(provider) ? slot.schedule.accountIds[provider] : [];
  return ids.length > 0 ? ids : [''];
}

const MEDIA_FIELD_NAMES: Record<string, string> = { youtube: 'video', instagram: 'file', bluesky: 'video', linkedin: 'video', threads: 'video', facebook: 'video', pinterest: 'video', '3speak': 'video', fanvue: 'video', telegram: 'video', tumblr: 'video', ghost: 'video', wordpress: 'video', blogger: 'video', mastodon: 'file', devto: 'image', hashnode: 'image' };

function mediaFieldName(provider: string): string {
  return MEDIA_FIELD_NAMES[provider] ?? 'video';
}

function appendPlanMedia(form: FormData, plan: ProviderPlan, media: SlotMedia): void {
  if (URL_INGEST_PROVIDERS.has(plan.provider) && media.storageRef !== undefined) {
    form.append('storedMediaPath', media.storageRef.path);
    form.append('storedMediaBucket', media.storageRef.bucket);
    form.append('storedMediaKind', media.contentType.startsWith('video/') ? 'video' : 'image');
    return;
  }
  if (media.bytes === null) {
    throw new Error(`media bytes are required to publish to ${plan.provider}`);
  }
  form.append(mediaFieldName(plan.provider), new File([media.bytes], media.name, { type: media.contentType }));
}

function appendExtraMedia(form: FormData, plan: ProviderPlan, media: SlotMedia, items: SlotMedia[]): void {
  if (!media.contentType.startsWith('image/')) return;
  if (!isSocialProvider(plan.provider)) return;
  if (!providerSupportsMultipleImages(plan.provider)) return;
  const extras = items.slice(1, providerMaxMediaItems(plan.provider));
  if (extras.length === 0) return;
  if (URL_INGEST_PROVIDERS.has(plan.provider)) {
    for (const item of extras) {
      if (item.storageRef === undefined) {
        throw new Error(`stored media is required to publish a carousel to ${plan.provider}`);
      }
      form.append('storedMediaPaths', item.storageRef.path);
      form.append('storedMediaBuckets', item.storageRef.bucket);
    }
    return;
  }
  for (const item of extras) {
    if (item.bytes === null) {
      throw new Error(`media bytes are required to publish to ${plan.provider}`);
    }
    form.append(mediaFieldName(plan.provider), new File([item.bytes], item.name, { type: item.contentType }));
  }
}

export function buildForm(plan: ProviderPlan, media: SlotMedia, firstComment: string | null, thumbnail: SlotMedia | null, mediaItems?: SlotMedia[]): FormData {
  const form = new FormData();
  for (const [name, value] of plan.fields) form.append(name, value);
  appendFirstComment(form, plan.provider, firstComment);
  if (isTextOnlyProvider(plan.provider)) {
    return form;
  }
  appendPlanMedia(form, plan, media);
  appendExtraMedia(form, plan, media, mediaItems ?? [media]);
  if (plan.provider === 'youtube' && thumbnail !== null) {
    if (thumbnail.bytes === null) {
      throw new Error('thumbnail bytes are required to publish to youtube');
    }
    form.append(THUMBNAIL_FIELD, new File([thumbnail.bytes], thumbnail.name, { type: thumbnail.contentType }));
  }
  return form;
}

export function processingRemote(source: Record<string, unknown>): ReturnType<typeof parsePendingRemote> {
  return source.errorCode === PUBLISH_PROCESSING_CODE ? parsePendingRemote(source.pendingRemote) : null;
}

export function addOutcomeWarning(outcome: AccountOutcome, code: string): void {
  const warnings = outcome.warnings === undefined ? [] : outcome.warnings;
  if (!warnings.includes(code)) outcome.warnings = [...warnings, code];
}
