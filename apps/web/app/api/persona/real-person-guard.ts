import type { NextResponse } from 'next/server';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES, errorMessage } from '@/lib/error-codes';

interface MachineFlags {
  isApiKey?: boolean;
  isOAuth?: boolean;
}

export function refuseMachineRealPersonDowngrade(
  auth: MachineFlags,
  requested: boolean | null,
  stored: boolean,
  route: string,
): NextResponse | null {
  const machine = auth.isApiKey === true || auth.isOAuth === true;
  if (!machine || requested !== false || !stored) return null;
  return apiErrorResponse(403, errorMessage(ERROR_CODES.REAL_PERSON_OWNER_ONLY), {
    route,
    code: ERROR_CODES.REAL_PERSON_OWNER_ONLY,
    field: 'isRealPerson',
  });
}
