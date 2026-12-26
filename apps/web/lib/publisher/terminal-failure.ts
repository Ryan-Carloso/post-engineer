import { logger } from '@/lib/logger';
import { scrubErrorText } from '@/lib/publisher/scrub-error';
import { attemptsOf, type AccountOutcome } from '@/lib/publisher/types';

function failedKey(outcome: AccountOutcome): string {
  const code = outcome.code === null ? '' : outcome.code;
  return [outcome.provider, outcome.accountId, outcome.video, code].join('\u0000');
}

export function snapshotFailedOutcomes(outcomes: readonly AccountOutcome[]): Set<string> {
  const snapshot = new Set<string>();
  for (const outcome of outcomes) {
    if (outcome.status === 'failed') snapshot.add(failedKey(outcome));
  }
  return snapshot;
}

export function newlyFailedOutcomes(
  before: ReadonlySet<string>,
  outcomes: readonly AccountOutcome[],
): AccountOutcome[] {
  return outcomes.filter((outcome) => outcome.status === 'failed' && !before.has(failedKey(outcome)));
}

function terminalError(message: string): Error {
  const error = new Error(message);
  error.name = 'TerminalPublishFailure';
  return error;
}

function nativeConfirmProps(outcome: AccountOutcome): Record<string, unknown> {
  const nativeCode = outcome.native?.confirmFailureCode;
  const nativeChecks = outcome.native?.checks;
  return {
    ...(typeof nativeCode === 'string' ? { native_confirm_code: nativeCode } : {}),
    ...(typeof nativeChecks === 'number' ? { native_confirm_checks: nativeChecks } : {}),
  };
}

export function reportTerminalProviderFailures(slotId: string, outcomes: readonly AccountOutcome[]): void {
  const reported = new Set<string>();
  for (const outcome of outcomes) {
    if (outcome.status !== 'failed') continue;
    const provider = outcome.provider === '' ? 'unknown' : outcome.provider;
    const code = outcome.code === null || outcome.code === '' ? 'retries_exhausted' : outcome.code;
    const fingerprint = `publish:${provider}:${code}`;
    if (reported.has(fingerprint)) continue;
    reported.add(fingerprint);
    const detail =
      typeof outcome.detail === 'string' && outcome.detail.trim() !== ''
        ? scrubErrorText(outcome.detail, 300)
        : undefined;
    logger.error('[publisher] terminal publish failure', terminalError(`terminal publish failure: ${provider}+${code}`), {
      slotId,
      provider,
      error_code: code,
      fingerprint,
      $exception_fingerprint: fingerprint,
      requiresUser: outcome.requiresUser,
      attempts: attemptsOf(outcome),
      ...nativeConfirmProps(outcome),
      ...(detail === undefined ? {} : { detail }),
    });
  }
}

export function reportTerminalSlotFailure(slotId: string, reason: string): void {
  const fingerprint = 'publish:slot:terminal';
  logger.error('[publisher] terminal publish failure', terminalError('terminal publish failure: slot'), {
    slotId,
    reason: scrubErrorText(reason, 200),
    fingerprint,
    $exception_fingerprint: fingerprint,
  });
}
