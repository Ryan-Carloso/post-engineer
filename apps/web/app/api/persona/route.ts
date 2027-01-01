import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.gen';
import { randomUUID } from 'crypto';
import { NextResponse, after } from 'next/server';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { requireSupabaseSession } from '@/lib/request-auth';
import { parsePersonaForm } from '@/lib/persona-schema';
import { rollbackStoragePath } from '@/lib/persona-photo';
import { removeMedia } from '@/lib/storage/media-store';
import { logger } from '@/lib/logger';
import { parsePatchBody, type PersonaPatchBody } from './patch-body';
import { parsePersonaIdQuery } from '@/lib/contracts/personas';
import { isUuid } from '@/lib/schedule-slot-id';
import { collectPersonaStoragePaths } from './delete-storage-paths';
import { cancelNativeOnSchedules } from '@/lib/native/sync-actions';
import { personaCheckViolationResponse } from './check-violation';
import { personaValidationError } from './validation-error';
import { savePersonaBinding } from './create-binding';
import { takeUploadedPhoto } from './take-photo';
import { apiErrorResponse, routeErrorResponse } from '@/lib/api-error';
import { ERROR_CODES } from '@/lib/error-codes';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { attachApiErrorProperties, resolveReportingUserId, withApiErrorReporting } from '@/lib/api-error-reporting';
import { attachCreationTotal } from '@/lib/creation-totals';
import { personaIdQuery } from './persona-id-query';
import { buildPersonaInsertRow } from './create-row';
import { applyPersonaPatchFields } from './patch-updates';
import { syncSlotsDispatch } from '@/lib/dispatch/dispatch';
import { idBatches, readAllIds } from '@/lib/supabase/id-batches';
import { runAfterResponse } from '@/lib/after-response';
import { releaseDeletedSlotMedia } from '@/lib/publisher/release-deleted-media';
import { readRequestForm } from '@/lib/request-body';

const PERSONA_FORM_MAX_BYTES = 256 * 1024;

async function postHandler(request: Request): Promise<NextResponse> {
  const { auth, error: authError } = await requireSupabaseSession(request);
  if (authError || !auth) return authError;
  const limited = await applyRateLimit(request, RATE_LIMITS.personaWrite, auth.userId);
  if (limited) return limited;
  const user = { id: auth.userId };
  const supabase = auth.isApiKey === true || auth.isOAuth === true
    ? createSupabaseServiceClient()
    : await createSupabaseServerClient();

  const form = await readRequestForm(request, 'POST /api/persona', {
    maxBytes: PERSONA_FORM_MAX_BYTES,
    malformed: () => personaValidationError('Invalid multipart payload.', 'POST /api/persona', { field: 'body' }),
  });
  if (!form.ok) return form.response;
  const parsed = parsePersonaForm(form.value);
  if (!parsed.ok) {
    return personaValidationError(parsed.error, 'POST /api/persona', { field: parsed.field });
  }
  const body = parsed.value;

  const personaId = randomUUID();
  let photoPath: string | null = null;
  if (body.photoUploadId !== null) {
    const taken = await takeUploadedPhoto('POST /api/persona', user.id, personaId, body.photoUploadId);
    if (!taken.ok) return taken.response;
    photoPath = taken.photoPath;
  }

  const { data: persona, error: insertError } = await createSupabaseServiceClient()
    .from('personas')
    .insert(buildPersonaInsertRow({
      personaId,
      userId: user.id,
      photoPath,
      values: body.values,
    }))
    .select('id')
    .single();

  if (insertError || !persona) {
    await rollbackStoragePath(supabase, photoPath);
    const rejected = personaCheckViolationResponse(insertError, 'POST /api/persona');
    if (rejected) return rejected;
    return routeErrorResponse(500, 'Failed to create persona.', 'POST /api/persona', {
      cause: insertError ? { code: insertError.code } : undefined,
    });
  }

  const binding = await savePersonaBinding(
    supabase,
    user.id,
    persona.id,
    body.values.publishingAccounts,
    photoPath,
  );
  if (!binding.ok) {
    return routeErrorResponse(binding.status, binding.error, 'POST /api/persona', { code: binding.code, cause: binding.cause });
  }

  const response = NextResponse.json({ success: true, personaId: persona.id });
  await attachCreationTotal(response, supabase, 'personas', 'personas_total', user.id);
  return response;
}

type PatchPersonaRow = { id: string; name: string; photo_path: string | null };

async function loadPatchPersona(
  supabase: SupabaseClient,
  personaId: string,
  userId: string,
): Promise<PatchPersonaRow | NextResponse> {
  const { data: persona, error: selectError } = await supabase
    .from('personas')
    .select('id, name, photo_path')
    .eq('id', personaId)
    .eq('user_id', userId)
    .single();
  if (selectError) {
    if (selectError.code === 'PGRST116') {
      return routeErrorResponse(404, 'Persona not found.', 'PATCH /api/persona');
    }
    logger.error('[api/persona] persona lookup failed', selectError);
    return routeErrorResponse(500, 'Failed to load persona.', 'PATCH /api/persona', {
      code: ERROR_CODES.INTERNAL_ERROR,
    });
  }
  if (!persona) return routeErrorResponse(404, 'Persona not found.', 'PATCH /api/persona');
  return persona as PatchPersonaRow;
}

async function rejectPersonaUpdate(
  supabase: SupabaseClient,
  updateError: { code?: string },
  persona: { photo_path: string | null },
  replacementPhotoPath: string | null,
  personaId: string,
): Promise<NextResponse> {
  if (replacementPhotoPath && replacementPhotoPath !== persona.photo_path) {
    await rollbackStoragePath(supabase, replacementPhotoPath);
  }
  const rejected = personaCheckViolationResponse(updateError, 'PATCH /api/persona');
  if (rejected) return rejected;
  logger.error('[api/persona] update failed', { persona_id: personaId, code: updateError.code });
  return routeErrorResponse(500, 'Failed to update persona.', 'PATCH /api/persona');
}

function patchPersonaId(request: Request): string | NextResponse {
  const parsedPersonaId = parsePersonaIdQuery(request.url);
  if (!parsedPersonaId.ok) {
    return personaValidationError(parsedPersonaId.error, 'PATCH /api/persona', { field: 'personaId' });
  }
  const personaId = parsedPersonaId.query.personaId;
  if (!isUuid(personaId)) {
    return personaValidationError('personaId must be a UUID.', 'PATCH /api/persona', { field: 'personaId' });
  }
  return personaId;
}

async function readPersonaPatch(request: Request): Promise<PersonaPatchBody | NextResponse> {
  const form = await readRequestForm(request, 'PATCH /api/persona', {
    maxBytes: PERSONA_FORM_MAX_BYTES,
    malformed: () => personaValidationError('Invalid multipart payload.', 'PATCH /api/persona', { field: 'body' }),
  });
  if (!form.ok) return form.response;
  const parsedPatch = parsePatchBody(form.value);
  if (!parsedPatch.ok) {
    return personaValidationError(parsedPatch.error, 'PATCH /api/persona', {
      logMessage: parsedPatch.logMessage,
      field: parsedPatch.field ?? 'body',
    });
  }
  return parsedPatch.value;
}

async function patchHandler(request: Request): Promise<NextResponse> {
  const { auth, error: authError } = await requireSupabaseSession(request);
  if (authError || !auth) return authError;
  const limited = await applyRateLimit(request, RATE_LIMITS.personaWrite, auth.userId);
  if (limited) return limited;
  const user = { id: auth.userId };
  const supabase = auth.isApiKey === true || auth.isOAuth === true
    ? createSupabaseServiceClient()
    : await createSupabaseServerClient();

  const personaId = patchPersonaId(request);
  if (personaId instanceof NextResponse) return personaId;

  const patch = await readPersonaPatch(request);
  if (patch instanceof NextResponse) return patch;

  const persona = await loadPatchPersona(supabase, personaId, user.id);
  if (persona instanceof NextResponse) return persona;

  const updates: Database['public']['Tables']['personas']['Update'] = {};
  const stalePaths: string[] = [];
  let replacementPhotoPath: string | null = null;

  if (patch.name !== null) {
    updates.name = patch.name.trim();
  }
  const patchError = applyPersonaPatchFields(patch, updates, {});
  if (patchError !== null) return personaValidationError(patchError, 'PATCH /api/persona', { field: 'body' });

  if (patch.photoUploadId !== null) {
    const taken = await takeUploadedPhoto('PATCH /api/persona', user.id, personaId, patch.photoUploadId);
    if (!taken.ok) return taken.response;
    const photoPath = taken.photoPath;
    updates.photo_path = photoPath;
    updates.avatar_url = null;
    replacementPhotoPath = photoPath;
    if (typeof persona.photo_path === 'string' && persona.photo_path && persona.photo_path !== photoPath) {
      stalePaths.push(persona.photo_path);
    }
  }

  if (Object.keys(updates).length === 0) {
    return personaValidationError('Nothing to update.', 'PATCH /api/persona', { field: 'body' });
  }

  const { error: updateError } = await createSupabaseServiceClient()
    .from('personas')
    .update(updates)
    .eq('id', personaId)
    .eq('user_id', user.id);
  if (updateError) {
    return rejectPersonaUpdate(supabase, updateError, persona, replacementPhotoPath, personaId);
  }

  if (stalePaths.length > 0) {
    const { error: storageError } = await removeMedia('personas', stalePaths, supabase);
    if (storageError) {
      logger.error('[api/persona] storage cleanup failed', storageError);
    }
  }

  return NextResponse.json({ success: true });
}

function deletedSlotIds(rows: unknown): string[] {
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((row: unknown) => {
    const id = typeof row === 'object' && row !== null ? (row as { id?: unknown }).id : null;
    return typeof id === 'string' ? [id] : [];
  });
}

type PersonaDeleteFail = (step: string, error: unknown, slotsDeleted: number) => NextResponse;

async function deleteSlotsByIds(
  service: ReturnType<typeof createSupabaseServiceClient>,
  userId: string,
  personaId: string,
  slotIds: string[],
  slotsDeleted: number,
  fail: PersonaDeleteFail,
): Promise<{ slotsDeleted: number } | { failure: NextResponse }> {
  let deleted = slotsDeleted;
  for (const slotBatch of idBatches(slotIds)) {
    const { data: deletedSlots, error: slotsError, count: slotsCount } = await service
      .from('scheduled_posts')
      .delete({ count: 'exact' })
      .in('id', slotBatch)
      .eq('user_id', userId)
      .select('id, status, media_kind, media_ref, thumbnail_upload_id');
    if (slotsError) return { failure: fail('scheduled_posts', slotsError, deleted) };
    if (slotsCount === null) {
      return { failure: fail('scheduled_posts', new Error('post delete came back without a total'), deleted) };
    }
    deleted += slotsCount;
    if (slotsCount > deletedSlots.length) {
      logger.warn('[api/persona] some deleted posts were not returned; their stored files stay', {
        persona_id: personaId,
        slotsDeleted: deleted,
        returned: deletedSlots.length,
      });
    }
    await runAfterResponse('deleted persona media cleanup', () => releaseDeletedSlotMedia(service, userId, deletedSlots));
    await syncSlotsDispatch(deletedSlotIds(deletedSlots));
  }
  return { slotsDeleted: deleted };
}

async function drainScheduleBatchSlots(
  service: ReturnType<typeof createSupabaseServiceClient>,
  userId: string,
  personaId: string,
  batch: string[],
  slotsDeleted: number,
  fail: PersonaDeleteFail,
): Promise<{ slotsDeleted: number; found: boolean } | { failure: NextResponse }> {
  let deleted = slotsDeleted;
  let found = false;
  for (;;) {
    let slotIds: string[];
    try {
      slotIds = await readAllIds(() =>
        service
          .from('scheduled_posts')
          .select('id', { count: 'exact' })
          .in('schedule_id', batch)
          .eq('user_id', userId),
      );
    } catch (error) {
      return { failure: fail('scheduled_posts-select', error, deleted) };
    }
    if (slotIds.length === 0) return { slotsDeleted: deleted, found };
    found = true;
    const swept = await deleteSlotsByIds(service, userId, personaId, slotIds, deleted, fail);
    if ('failure' in swept) return swept;
    if (swept.slotsDeleted === deleted) {
      return { failure: fail('scheduled_posts', new Error('post delete made no progress'), deleted) };
    }
    deleted = swept.slotsDeleted;
  }
}

async function deletePersonaSlots(
  service: ReturnType<typeof createSupabaseServiceClient>,
  userId: string,
  personaId: string,
  scheduleIds: string[],
  fail: PersonaDeleteFail,
): Promise<{ slotsDeleted: number } | { failure: NextResponse }> {
  let slotsDeleted = 0;
  for (;;) {
    let foundAny = false;
    for (const batch of idBatches(scheduleIds)) {
      const drained = await drainScheduleBatchSlots(service, userId, personaId, batch, slotsDeleted, fail);
      if ('failure' in drained) return drained;
      slotsDeleted = drained.slotsDeleted;
      foundAny = foundAny || drained.found;
    }
    if (!foundAny) break;
  }
  return { slotsDeleted };
}

async function deleteHandler(request: Request): Promise<NextResponse> {
  const ROUTE = 'DELETE /api/persona';
  const { auth, error: authError } = await requireSupabaseSession(request);
  if (authError || !auth) return authError;
  const limited = await applyRateLimit(request, RATE_LIMITS.personaDelete, auth.userId);
  if (limited) return limited;
  const user = { id: auth.userId };
  const supabase = auth.isApiKey === true || auth.isOAuth === true
    ? createSupabaseServiceClient()
    : await createSupabaseServerClient();

  const requested = personaIdQuery(request, ROUTE);
  if ('error' in requested) return requested.error;
  const personaId = requested.personaId;

  const { data: persona, error: selectError } = await supabase
    .from('personas')
    .select('id, name, photo_path')
    .eq('id', personaId)
    .eq('user_id', user.id)
    .single();
  if (selectError || !persona) {
    if (selectError?.code === 'PGRST116') {
      return apiErrorResponse(404, 'Persona not found.', {
        route: ROUTE,
        code: ERROR_CODES.PERSONA_NOT_FOUND,
      });
    }
    logger.error('[api/persona] persona lookup failed', selectError);
    return apiErrorResponse(500, 'Failed to load persona.', {
      route: ROUTE,
      code: ERROR_CODES.INTERNAL_ERROR,
    });
  }

  const paths = collectPersonaStoragePaths(persona);

  const service = createSupabaseServiceClient();
  const completedSteps: string[] = [];
  let slotsDeleted = 0;
  const cascadeFail = (step: string, error: unknown, deletedSoFar: number = slotsDeleted): NextResponse => {
    logger.error(`[api/persona] cascade delete failed at ${step}`, error, {
      persona_id: personaId,
      completedSteps,
      slotsDeleted: deletedSoFar,
    });
    return apiErrorResponse(500, 'Failed to delete persona.', {
      route: ROUTE,
      code: ERROR_CODES.INTERNAL_ERROR,
    });
  };

  let scheduleIds: string[];
  try {
    scheduleIds = await readAllIds(() =>
      supabase.from('schedules').select('id', { count: 'exact' }).eq('persona_id', personaId).eq('user_id', user.id),
    );
  } catch (error) {
    return cascadeFail('schedules-select', error);
  }

  try {
    const nativeFailure = await cancelNativeOnSchedules(ROUTE, scheduleIds, user.id);
    if (nativeFailure !== null) return nativeFailure;
  } catch (error) {
    return cascadeFail('native-cancel', error);
  }
  const slots = await deletePersonaSlots(service, user.id, personaId, scheduleIds, cascadeFail);
  if ('failure' in slots) return slots.failure;
  slotsDeleted = slots.slotsDeleted;
  completedSteps.push('scheduled_posts');

  const { error: schedulesDeleteError, count: schedulesCount } = await service
    .from('schedules')
    .delete({ count: 'exact' })
    .eq('persona_id', personaId)
    .eq('user_id', user.id);
  if (schedulesDeleteError) return cascadeFail('schedules', schedulesDeleteError);
  completedSteps.push('schedules');

  const { error: deleteError } = await service
    .from('personas')
    .delete()
    .eq('id', personaId)
    .eq('user_id', user.id);
  if (deleteError) {
    return cascadeFail('personas', deleteError);
  }
  completedSteps.push('personas');

  if (paths.length > 0) {
    after(async () => {
      const { error: storageError } = await removeMedia('personas', paths, supabase);
      if (storageError) {
        logger.error('[api/persona] storage cleanup failed after delete', storageError, { paths });
      }
    });
  }

  const response = NextResponse.json({
    success: true,
  });
  attachApiErrorProperties(response, {
    persona_id: personaId,
    schedulesDeleted: schedulesCount ?? scheduleIds.length,
    slotsDeleted,
  });
  return response;
}


export const POST = withApiErrorReporting('POST /api/persona', postHandler, { getUserId: resolveReportingUserId });
export const DELETE = withApiErrorReporting('DELETE /api/persona', deleteHandler, { getUserId: resolveReportingUserId });
export const PATCH = withApiErrorReporting('PATCH /api/persona', patchHandler, { getUserId: resolveReportingUserId });
