import { NextResponse } from 'next/server';
import { requireSupabaseSession } from '@/lib/request-auth';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { isScopedApiKey } from '@/lib/api-keys';
import { logger } from '@/lib/logger';
import { toSameOriginAssetPath } from '@/lib/image-source';
import { signMediaReadUrl } from '@/lib/storage/media-store';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { apiErrorResponse } from '@/lib/api-error';
import {
  emptyPersonaDefaultAccounts,
  getPersonaDefaultAccountsForPersonas,
  type PersonaDefaultAccounts,
} from '@/lib/persona-publishing-accounts';
import { applyRateLimit, CALLER_RATE_LIMITS, profileForCaller } from '@/lib/rate-limit';

const PHOTO_URL_STABLE_SECONDS = 30 * 60;
const PHOTO_URL_EXPIRES_SECONDS = PHOTO_URL_STABLE_SECONDS + 60 * 60;

async function getHandler(request: Request): Promise<NextResponse> {
  const { auth, error: authError } = await requireSupabaseSession(request);
  if (authError || !auth) {
    return NextResponse.json(
      { authenticated: false, personas: [], message: 'Authentication required.' },
      { status: 401 },
    );
  }
  const limited = await applyRateLimit(request, profileForCaller(auth, CALLER_RATE_LIMITS.personaList), auth.userId);
  if (limited) return limited;

  const supabase = createSupabaseServiceClient();
  let query = supabase
    .from('personas')
    .select('id, name, photo_path, avatar_url, created_at, ai_label')
    .eq('user_id', auth.userId);

  const scopedIds = auth.personaIds;
  if (isScopedApiKey(auth) && scopedIds) {
    query = query.in('id', scopedIds);
  }

  const { data, error } = await query.order('created_at', { ascending: false });

  if (error) {
    logger.error('[api/persona/list] query failed', error, { code: error.code });
    return apiErrorResponse(500, 'Failed to list personas.', {
      route: 'GET /api/persona/list',
      code: 'INTERNAL_ERROR',
    });
  }

  const records = data === null || data === undefined ? [] : data;
  const personaIds = records.map((record) => record.id);

  const photoUrlByPath = new Map<string, Promise<string | undefined>>();
  const photoUrlPromises = records.map((record) => {
    const path = record.photo_path;
    if (path === null || path === '') return Promise.resolve(undefined);
    let promise = photoUrlByPath.get(path);
    if (!promise) {
      promise = signedPhotoUrl(supabase, path);
      photoUrlByPath.set(path, promise);
    }
    return promise;
  });

  let bindingsByPersona: Map<string, PersonaDefaultAccounts> = new Map();
  if (personaIds.length > 0) {
    try {
      bindingsByPersona = await getPersonaDefaultAccountsForPersonas(supabase, personaIds);
    } catch (error) {
      logger.error('[api/persona/list] persona_default_accounts query failed', error);
      return apiErrorResponse(500, 'Failed to list personas.', {
        route: 'GET /api/persona/list',
        code: 'INTERNAL_ERROR',
      });
    }
  }

  const personas = await Promise.all(
    records.map(async (record, index) => ({
      id: record.id,
      name: record.name,
      createdAt: record.created_at,
      avatarUrl: toSameOriginAssetPath(record.avatar_url) ?? undefined,
      photoUrl: await photoUrlPromises[index],
      aiLabel: record.ai_label === true,
      boundAccounts: bindingsByPersona.get(record.id) ?? emptyPersonaDefaultAccounts(),
    })),
  );

  return NextResponse.json({ authenticated: true, personas });
}

async function signedPhotoUrl(
  supabase: ReturnType<typeof createSupabaseServiceClient>,
  path: string | null,
): Promise<string | undefined> {
  if (path === null || path === '') return undefined;
  try {
    return await signMediaReadUrl('personas', path, PHOTO_URL_EXPIRES_SECONDS, supabase, {
      stableForSeconds: PHOTO_URL_STABLE_SECONDS,
    });
  } catch (error) {
    logger.error('[api/persona/list] photo sign failed', error);
    return undefined;
  }
}

export const GET = withApiErrorReporting('GET /api/persona/list', getHandler, {
  reportSuccess: false,
  getUserId: resolveReportingUserId,
});
