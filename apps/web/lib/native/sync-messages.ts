import { PROVIDER_LABELS } from '@/lib/account-options';
import { ERROR_CODES, formatErrorMessage } from '@/lib/error-codes';
import type { NativeFailureCode, NativeNetwork } from '@/lib/native/types';
import { scrubErrorText } from '@/lib/publisher/scrub-error';

export interface NativeRefusal {
  status: number;
  code: string;
  message: string;
}

const MAX_REASON_CHARS = 200;

function label(network: NativeNetwork): string {
  return PROVIDER_LABELS[network];
}

function reasonOf(message: string): string {
  const cleaned = scrubErrorText(message, MAX_REASON_CHARS).trim();
  return cleaned === '' ? 'no reason given' : cleaned;
}

export function frozenRefusal(network: NativeNetwork): NativeRefusal {
  return {
    status: 409,
    code: ERROR_CODES.NATIVE_FROZEN,
    message: formatErrorMessage(ERROR_CODES.NATIVE_FROZEN, { network: label(network) }),
  };
}

export function editRefusal(
  network: NativeNetwork,
  failure: { code: NativeFailureCode; message: string },
): NativeRefusal {
  const params = { network: label(network), reason: reasonOf(failure.message) };
  if (failure.code === 'unauthorized') {
    return { status: 409, code: ERROR_CODES.NATIVE_EDIT_REFUSED, message: formatErrorMessage(ERROR_CODES.NATIVE_EDIT_UNAUTHORIZED, params) };
  }
  return { status: 502, code: ERROR_CODES.NATIVE_EDIT_REFUSED, message: formatErrorMessage(ERROR_CODES.NATIVE_EDIT_REFUSED, params) };
}

export function removalRefusal(
  network: NativeNetwork,
  failure: { code: NativeFailureCode; message: string },
): NativeRefusal {
  return {
    status: 502,
    code: ERROR_CODES.NATIVE_REMOVAL_FAILED,
    message: formatErrorMessage(ERROR_CODES.NATIVE_REMOVAL_FAILED, { network: label(network), reason: reasonOf(failure.message) }),
  };
}

export function cancelRefusal(
  network: NativeNetwork,
  failure: { code: NativeFailureCode; message: string },
): NativeRefusal {
  return {
    status: 409,
    code: ERROR_CODES.NATIVE_CANCEL_FAILED,
    message: formatErrorMessage(ERROR_CODES.NATIVE_CANCEL_FAILED, { network: label(network), reason: reasonOf(failure.message) }),
  };
}

export function openOnNetworkRefusal(network: NativeNetwork, remoteUrl: string | null): NativeRefusal {
  const base = formatErrorMessage(ERROR_CODES.NATIVE_OPEN_ON_NETWORK, { network: label(network) });
  return {
    status: 409,
    code: ERROR_CODES.NATIVE_OPEN_ON_NETWORK,
    message: remoteUrl === null ? base : `${base} ${remoteUrl}`,
  };
}

export function notScheduledRefusal(network: NativeNetwork): NativeRefusal {
  return {
    status: 409,
    code: ERROR_CODES.NATIVE_NOT_SCHEDULED,
    message: formatErrorMessage(ERROR_CODES.NATIVE_NOT_SCHEDULED, { network: label(network) }),
  };
}

export function combinedRefusal(refusals: readonly NativeRefusal[]): NativeRefusal {
  if (refusals.length === 1) {
    const only = refusals[0];
    if (only !== undefined) return only;
  }
  const status = refusals.some((refusal) => refusal.status >= 500) ? 502 : 409;
  return {
    status,
    code: ERROR_CODES.NATIVE_CANCEL_FAILED,
    message: refusals.map((refusal) => refusal.message).join(' '),
  };
}
