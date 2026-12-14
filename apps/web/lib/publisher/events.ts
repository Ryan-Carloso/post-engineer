import { trackApiEvent, trackApiEventAs } from '@/lib/analytics';
import type { ProviderFailure } from '@/lib/publisher/publish-accounts';
import { nonEmptyErrorReason } from '@/lib/publisher/scrub-error';
import type { PublishSlot } from '@/lib/publisher/types';

export function trackPublishEvent(event: string, properties: Record<string, unknown>): void {
  const userId = properties.user_id;
  if (typeof userId === 'string' && userId !== '' && userId !== 'unknown') {
    trackApiEventAs(userId, event, properties);
    return;
  }
  trackApiEvent(event, properties);
}

export function nativeHandoffProperties(
  slot: PublishSlot,
  outcome: {
    provider: string;
    native?: { remoteId: string; remoteUrl?: string; publishAt: string; privacy?: string };
  },
  url: string | null = null,
): Record<string, unknown> {
  const native = outcome.native;
  const privacy = native?.privacy ?? (outcome.provider === 'youtube' ? (slot.youtubePrivacy ?? 'public') : null);
  return {
    ...publishTrackingContext(slot),
    provider: outcome.provider,
    videoId: native?.remoteId ?? null,
    remoteUrl: url ?? native?.remoteUrl ?? null,
    publishAt: native?.publishAt ?? null,
    privacy,
  };
}

export function publishTrackingContext(slot: PublishSlot): Record<string, unknown> {
  const context: Record<string, unknown> = { slotId: slot.id };
  if (slot.userId !== null) context.user_id = slot.userId;
  if (slot.schedule.id !== null) context.schedule_id = slot.schedule.id;
  if (slot.schedule.personaId !== null) context.persona_id = slot.schedule.personaId;
  return context;
}

export function providerFailedProperties(slot: PublishSlot, failure: ProviderFailure): Record<string, unknown> {
  const properties: Record<string, unknown> = {
    ...publishTrackingContext(slot),
    provider: failure.provider === '' ? 'unknown' : failure.provider,
    status_code: failure.status,
    reason: failure.code !== undefined && failure.code !== '' ? failure.code : 'Error',
  };
  if (failure.code !== undefined && failure.code !== '') properties.error_code = failure.code;
  return properties;
}

export function classifiedFailureFields(
  outcomes: readonly { status: string; code: string | null; provider: string }[],
): Record<string, unknown> {
  const first = outcomes.find((outcome) => outcome.status === 'failed' || outcome.status === 'retrying');
  if (first === undefined) return {};
  return {
    error_code: first.code === null || first.code === '' ? 'transient' : first.code,
    failed_provider: first.provider === '' ? 'unknown' : first.provider,
  };
}

export function publishFailedProperties(
  slot: PublishSlot,
  reason: string,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    ...publishTrackingContext(slot),
    reason: nonEmptyErrorReason(reason, 'Error', 200),
    ...extra,
  };
}

export function partialFailureProperties(
  slot: PublishSlot,
  failedProviders: string[],
  publishedProviders: string[],
): Record<string, unknown> {
  const why = failedProviders.join(',') || 'partial_failure';
  return {
    ...publishTrackingContext(slot),
    failed_providers: failedProviders,
    published_providers: publishedProviders,
    reason: nonEmptyErrorReason(why, 'partial_failure', 200),
  };
}
