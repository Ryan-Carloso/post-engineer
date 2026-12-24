import { trackApiEvent, trackApiEventAs } from '@/lib/analytics';
import type { ProviderFailure } from '@/lib/publisher/publish-accounts';
import { nonEmptyErrorReason, scrubErrorText } from '@/lib/publisher/scrub-error';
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
  const provider = failure.provider === '' ? 'unknown' : failure.provider;
  const statusCode = failure.status;
  const reason = failure.code !== '' ? failure.code : 'Error';
  const terminal = failure.terminal;
  const attempts = failure.attempts;
  const properties: Record<string, unknown> = {
    ...publishTrackingContext(slot),
    provider,
    status_code: statusCode,
    reason,
    terminal,
    attempts,
  };
  if (failure.code !== '') properties.error_code = failure.code;
  if (typeof failure.detail === 'string' && failure.detail.trim() !== '') {
    properties.detail = scrubErrorText(failure.detail, 300);
  }
  return properties;
}

interface ClassifiedOutcome {
  status: string;
  code: string | null;
  provider: string;
}

function classifiedCode(outcome: ClassifiedOutcome): string {
  return outcome.code === null || outcome.code === '' ? 'transient' : outcome.code;
}

function classifiedProvider(outcome: ClassifiedOutcome): string {
  return outcome.provider === '' ? 'unknown' : outcome.provider;
}

export function classifiedFailureFields(
  outcomes: readonly ClassifiedOutcome[],
  retryable = false,
): Record<string, unknown> {
  const preferred = retryable ? 'retrying' : 'failed';
  const first =
    outcomes.find((outcome) => outcome.status === preferred) ??
    outcomes.find((outcome) => outcome.status === 'failed' || outcome.status === 'retrying');
  if (first === undefined) return {};
  const errorCode = classifiedCode(first);
  const failedProvider = classifiedProvider(first);
  return { error_code: errorCode, failed_provider: failedProvider };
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
  outcomes: readonly ClassifiedOutcome[],
): Record<string, unknown> {
  const why = failedProviders.join(',') || 'partial_failure';
  const reason = nonEmptyErrorReason(why, 'partial_failure', 200);
  const failed = outcomes.filter(
    (outcome) =>
      (outcome.status === 'failed' || outcome.status === 'retrying') && failedProviders.includes(outcome.provider),
  );
  const failedProviderErrors = [
    ...new Set(failed.map((outcome) => `${classifiedProvider(outcome)}:${classifiedCode(outcome)}`)),
  ];
  const properties: Record<string, unknown> = {
    ...publishTrackingContext(slot),
    failed_providers: failedProviders,
    published_providers: publishedProviders,
    reason,
    failed_provider_errors: failedProviderErrors,
  };
  const first = failed[0];
  if (first !== undefined) {
    properties.error_code = classifiedCode(first);
    properties.failed_provider = classifiedProvider(first);
  } else if (failedProviders.length > 0) {
    properties.error_code = 'transient';
    properties.failed_provider = failedProviders[0] === '' ? 'unknown' : failedProviders[0];
    properties.failed_provider_errors = failedProviders.map(
      (provider) => `${provider === '' ? 'unknown' : provider}:transient`,
    );
  }
  return properties;
}
