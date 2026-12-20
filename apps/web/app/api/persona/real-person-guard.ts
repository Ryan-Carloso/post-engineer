import type { SupabaseClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { apiErrorResponse, routeErrorResponse } from '@/lib/api-error';
import { ERROR_CODES, errorMessage } from '@/lib/error-codes';

const ROUTE = 'PATCH /api/persona';

interface MachineFlags {
  isApiKey?: boolean;
  isOAuth?: boolean;
}

export interface PatchablePersona {
  id: string;
  name: string;
  photo_path: string | null;
  is_real_person: boolean;
}

export function refuseMachineRealPersonDowngrade(auth: MachineFlags, requested: boolean | null, stored: boolean): NextResponse | null {
  const machine = auth.isApiKey === true || auth.isOAuth === true;
  if (!machine || requested !== false || !stored) return null;
  return apiErrorResponse(403, errorMessage(ERROR_CODES.REAL_PERSON_OWNER_ONLY), {
    route: ROUTE,
    code: ERROR_CODES.REAL_PERSON_OWNER_ONLY,
    field: 'isRealPerson',
  });
}

export async function loadPatchablePersona(
  supabase: SupabaseClient,
  target: { personaId: string; userId: string },
  auth: MachineFlags,
  requestedRealPerson: boolean | null,
): Promise<PatchablePersona | NextResponse> {
  const { data, error } = await supabase
    .from('personas')
    .select('id, name, photo_path, is_real_person')
    .eq('id', target.personaId)
    .eq('user_id', target.userId)
    .single();
  if (error || !data) return routeErrorResponse(404, 'Persona not found.', ROUTE);
  const refused = refuseMachineRealPersonDowngrade(auth, requestedRealPerson, data.is_real_person);
  return refused ?? data;
}
