import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.gen';
import { randomUUID } from 'crypto';
import { NextResponse, after } from 'next/server';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { requireSupabaseSession } from '@/lib/request-auth';
import { isPersonaAllowed } from '@/lib/api-keys';
import { parsePersonaForm, type ParsedPersonaForm } from '@/lib/persona-schema';
import { rollbackStoragePath } from '@/lib/persona-photo';
import { removeMedia } from '@/lib/storage/media-store';
import { logger } from '@/lib/logger';
import { parsePatchBody, type PersonaPatchBody } from './patch-body';
import { parsePersonaIdQuery } from '@/lib/contracts/personas';
import { collectPersonaStoragePaths } from './delete-storage-paths';
import { cancelNativeOnSchedules } from '@/lib/native/sync-actions';
import { personaCheckViolationResponse } from './check-violation';
import { personaValidationError } from './validation-error';
import { savePersonaBinding } from './create-binding';
import { grantCreatorKey } from './grant-creator-key';
import { PIPELINE_TEMPLATES, type PipelineTemplate } from '@/lib/contracts/persona-pipeline-templates';
import { rollbackCreatedPersona } from './rollback-created';
import { takeUploadedPhoto } from './take-photo';
import { apiErrorResponse, routeErrorResponse } from '@/lib/api-error';
import { ERROR_CODES } from '@/lib/error-codes';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { attachApiErrorProperties, resolveReportingUserId, withApiErrorReporting } from '@/lib/api-error-reporting';
import { attachCreationTotal } from '@/lib/creation-totals';
import { scopedPersonaIdQuery } from './persona-id-query';
import { buildPersonaInsertRow } from './create-row';
import { applyPersonaPatchFields } from './patch-updates';
import { syncSlotsDispatch } from '@/lib/dispatch/dispatch';
import { IdentityCardHistoryError, recordIdentityCardVersion } from '@/lib/persona-identity-card-history';

type MachineAuth = { isApiKey?: boolean; isOAuth?: boolean };

function isMachineAuth(auth: MachineAuth): boolean {
  return auth.isApiKey === true || auth.isOAuth === true;
}

async function personaSupabaseClient(auth: MachineAuth) {
  return isMachineAuth(auth) ? createSupabaseServiceClient() : createSupabaseServerClient();
}

async function parseCreatePersonaRequest(
  request: Request,
): Promise<{ body: ParsedPersonaForm; template: PipelineTemplate } | NextResponse> {
  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return personaValidationError('Invalid multipart payload.', 'POST /api/persona', { field: 'body' });
  }
  const parsed = parsePersonaForm(formData);
  if (!parsed.ok) {
    return personaValidationError(parsed.error, 'POST /api/persona', { field: parsed.field });
  }
  const template = PIPELINE_TEMPLATES[parsed.value.values.pipelineTemplate];
  if (template === undefined) {
    return personaValidationError(
      `pipelineTemplate must be one of: ${Object.keys(PIPELINE_TEMPLATES).join(', ')}.`,
      'POST /api/persona',
    );
  }
  return { body: parsed.value, template };
}

async function saveDefaultPersonaPipeline(
  userId: string,
  personaId: string,
  template: PipelineTemplate,
): Promise<{ error: { code?: string; message?: string } | null; cause: unknown }> {
  try {
    const result = await createSupabaseServiceClient().rpc('save_persona_pipeline', {
      p_user_id: userId,
      p_persona_id: personaId,
      p_slug: 'default',
      p_name: 'Pipeline',
      p_is_default: true,
      p_nodes: template.graph.nodes,
      p_edges: template.graph.edges,
    });
    const rpcError = result.error;
    return {
      error: rpcError === null ? null : { code: rpcError.code, message: rpcError.message },
      cause: rpcError,
    };
  } catch (error) {
    return {
      error: { message: error instanceof Error ? error.message : 'save_persona_pipeline failed' },
      cause: error,
    };
  }
}

async function recordIdentityCardBestEffort(personaId: string, write: () => Promise<unknown>): Promise<void> {
  try {
    await write();
  } catch (error) {
    if (error instanceof IdentityCardHistoryError && error.code === 'purge_failed') throw error;
    logger.error('[api/persona] identity card history write failed; persona write already committed', undefined, {
      personaId,
      code: error instanceof IdentityCardHistoryError ? error.code : 'unknown',
    });
  }
}

async function recordIdentityCardOrPurgeFailure(
  route: string,
  personaId: string,
  write: () => Promise<unknown>,
): Promise<NextResponse | null> {
  try {
    await recordIdentityCardBestEffort(personaId, write);
    return null;
  } catch (error) {
    if (!(error instanceof IdentityCardHistoryError) || error.code !== 'purge_failed') throw error;
    return routeErrorResponse(
      500,
      'Failed to clear the identity card history. Please retry clearing the identity card.',
      route,
      { code: ERROR_CODES.INTERNAL_ERROR, metadata: { personaId, historyCode: error.code } },
    );
  }
}

async function recordCreatedIdentityCard(
  auth: MachineAuth,
  userId: string,
  personaId: string,
  card: ParsedPersonaForm['values']['identityCard'],
): Promise<NextResponse | null> {
  if (card === null) return null;
  return recordIdentityCardOrPurgeFailure('POST /api/persona', personaId, () => recordIdentityCardVersion(createSupabaseServiceClient(), {
    userId,
    personaId,
    card,
    author: isMachineAuth(auth) ? 'agent' : 'owner',
  }));
}

async function postHandler(request: Request): Promise<NextResponse> {
  const { auth, error: authError } = await requireSupabaseSession(request);
  if (authError || !auth) return authError;
  const limited = await applyRateLimit(request, RATE_LIMITS.personaWrite, auth.userId);
  if (limited) return limited;
  const user = { id: auth.userId };
  const supabase = await personaSupabaseClient(auth);

  const createRequest = await parseCreatePersonaRequest(request);
  if (createRequest instanceof NextResponse) return createRequest;
  const { body, template } = createRequest;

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

  const { error: pipelineError, cause: pipelineCause } = await saveDefaultPersonaPipeline(user.id, persona.id, template);
  if (pipelineError !== null) {
    logger.error('[api/persona] pipeline save failed; rolling back creation', pipelineCause, {
      personaId: persona.id,
      pipelineTemplate: body.values.pipelineTemplate,
    });
    await rollbackCreatedPersona(
      supabase,
      { userId: user.id, personaId: persona.id, photoPath },
      '[api/persona] creation rollback failed after pipeline save',
    );
    return routeErrorResponse(500, 'Failed to save the persona pipeline.', 'POST /api/persona', {
      code: ERROR_CODES.INTERNAL_ERROR,
      cause: pipelineCause,
    });
  }

  const granted = await grantCreatorKey(supabase, auth, { userId: user.id, personaId: persona.id, photoPath });
  if (!granted.ok) {
    return routeErrorResponse(500, 'Failed to give the API key access to the new persona.', 'POST /api/persona', {
      code: ERROR_CODES.INTERNAL_ERROR,
      cause: granted.cause,
    });
  }

  const purgeFailure = await recordCreatedIdentityCard(auth, user.id, persona.id, body.values.identityCard);
  if (purgeFailure) return purgeFailure;
  const response = NextResponse.json({ success: true, personaId: persona.id });
  await attachCreationTotal(response, supabase, 'personas', 'personas_total', user.id);
  return response;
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
  logger.error('[api/persona] update failed', { personaId, code: updateError.code });
  return routeErrorResponse(500, 'Failed to update persona.', 'PATCH /api/persona');
}

function resolvePatchPersonaId(
  request: Request,
  auth: MachineAuth & { personaIds?: string[] | null },
): string | NextResponse {
  const parsedPersonaId = parsePersonaIdQuery(request.url);
  if (!parsedPersonaId.ok) return personaValidationError(parsedPersonaId.error, 'PATCH /api/persona', { field: 'personaId' });
  if (!isPersonaAllowed(auth.personaIds, parsedPersonaId.query.personaId)) {
    return routeErrorResponse(403, 'This API key does not have access to this persona.', 'PATCH /api/persona');
  }
  return parsedPersonaId.query.personaId;
}

type PersonaUpdate = Database['public']['Tables']['personas']['Update'];

async function applyPatchPhoto(input: {
  userId: string;
  personaId: string;
  photoUploadId: string | null;
  currentPhotoPath: string | null;
  updates: PersonaUpdate;
  stalePaths: string[];
}): Promise<{ replacementPhotoPath: string | null } | NextResponse> {
  if (input.photoUploadId === null) return { replacementPhotoPath: null };
  const taken = await takeUploadedPhoto('PATCH /api/persona', input.userId, input.personaId, input.photoUploadId);
  if (!taken.ok) return taken.response;
  input.updates.photo_path = taken.photoPath;
  input.updates.avatar_url = null;
  if (typeof input.currentPhotoPath === 'string' && input.currentPhotoPath && input.currentPhotoPath !== taken.photoPath) {
    input.stalePaths.push(input.currentPhotoPath);
  }
  return { replacementPhotoPath: taken.photoPath };
}

async function recordPatchedIdentityCard(
  service: ReturnType<typeof createSupabaseServiceClient>,
  auth: MachineAuth,
  userId: string,
  personaId: string,
  identityCard: PersonaPatchBody['identityCard'],
): Promise<NextResponse | null> {
  if (identityCard.status === 'absent') return null;
  return recordIdentityCardOrPurgeFailure('PATCH /api/persona', personaId, () => recordIdentityCardVersion(service, {
    userId,
    personaId,
    card: identityCard.status === 'set' ? identityCard.card : null,
    author: isMachineAuth(auth) ? 'agent' : 'owner',
  }));
}

async function cleanupStalePersonaPhotos(supabase: SupabaseClient, stalePaths: string[]): Promise<void> {
  if (stalePaths.length === 0) return;
  const { error: storageError } = await removeMedia('personas', stalePaths, supabase);
  if (storageError) {
    logger.error('[api/persona] storage cleanup failed', storageError);
  }
}

async function patchHandler(request: Request): Promise<NextResponse> {
  const { auth, error: authError } = await requireSupabaseSession(request);
  if (authError || !auth) return authError;
  const limited = await applyRateLimit(request, RATE_LIMITS.personaWrite, auth.userId);
  if (limited) return limited;
  const user = { id: auth.userId };
  const supabase = await personaSupabaseClient(auth);

  const personaId = resolvePatchPersonaId(request, auth);
  if (personaId instanceof NextResponse) return personaId;

  const parsedPatch = await parsePatchBody(request);
  if (!parsedPatch.ok) {
    return personaValidationError(parsedPatch.error, 'PATCH /api/persona', {
      logMessage: parsedPatch.logMessage,
      field: 'body',
    });
  }
  const patch = parsedPatch.value;

  const { data: persona, error: selectError } = await supabase
    .from('personas')
    .select('id, name, photo_path')
    .eq('id', personaId)
    .eq('user_id', user.id)
    .single();
  if (selectError || !persona) return routeErrorResponse(404, 'Persona not found.', 'PATCH /api/persona');

  const updates: PersonaUpdate = {};
  const stalePaths: string[] = [];

  if (patch.name !== null) {
    updates.name = patch.name.trim();
  }
  const patchError = applyPersonaPatchFields(patch, updates, {});
  if (patchError !== null) return personaValidationError(patchError, 'PATCH /api/persona', { field: 'body' });

  const photo = await applyPatchPhoto({
    userId: user.id,
    personaId,
    photoUploadId: patch.photoUploadId,
    currentPhotoPath: persona.photo_path,
    updates,
    stalePaths,
  });
  if (photo instanceof NextResponse) return photo;
  const { replacementPhotoPath } = photo;

  if (Object.keys(updates).length === 0) {
    return personaValidationError('Nothing to update.', 'PATCH /api/persona', { field: 'body' });
  }

  const service = createSupabaseServiceClient();
  const { error: updateError } = await service
    .from('personas')
    .update(updates)
    .eq('id', personaId)
    .eq('user_id', user.id);
  if (updateError) {
    return rejectPersonaUpdate(supabase, updateError, persona, replacementPhotoPath, personaId);
  }
  const purgeFailure = await recordPatchedIdentityCard(service, auth, user.id, personaId, patch.identityCard);
  await cleanupStalePersonaPhotos(supabase, stalePaths);
  if (purgeFailure) return purgeFailure;

  return NextResponse.json({ success: true });
}

function deletedSlotIds(rows: unknown): string[] {
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((row: unknown) => {
    const id = typeof row === 'object' && row !== null ? (row as { id?: unknown }).id : null;
    return typeof id === 'string' ? [id] : [];
  });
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

  const requested = scopedPersonaIdQuery(request, auth.personaIds, ROUTE);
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
  const cascadeFail = (step: string, error: unknown): NextResponse => {
    logger.error(`[api/persona] cascade delete failed at ${step}`, error, {
      personaId,
      completedSteps,
    });
    return apiErrorResponse(500, 'Failed to delete persona.', {
      route: ROUTE,
      code: ERROR_CODES.INTERNAL_ERROR,
    });
  };

  const { data: scheduleRows, error: schedulesError } = await supabase
    .from('schedules')
    .select('id')
    .eq('persona_id', personaId)
    .eq('user_id', user.id);
  if (schedulesError) return cascadeFail('schedules-select', schedulesError);
  const scheduleIds = (scheduleRows ?? [])
    .map((row) => (typeof row === 'object' && row !== null ? (row as { id: unknown }).id : null))
    .filter((id): id is string => typeof id === 'string');

  const nativeFailure = await cancelNativeOnSchedules(ROUTE, scheduleIds, user.id);
  if (nativeFailure !== null) return nativeFailure;

  let slotsDeleted = 0;
  if (scheduleIds.length > 0) {
    const { data: deletedSlots, error: slotsError, count: slotsCount } = await service
      .from('scheduled_posts')
      .delete({ count: 'exact' })
      .in('schedule_id', scheduleIds)
      .eq('user_id', user.id)
      .select('id');
    if (slotsError) return cascadeFail('scheduled_posts', slotsError);
    slotsDeleted = slotsCount ?? 0;
    completedSteps.push('scheduled_posts');
    await syncSlotsDispatch(deletedSlotIds(deletedSlots));
  }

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
    personaId,
    schedulesDeleted: schedulesCount ?? scheduleIds.length,
    slotsDeleted,
  });
  return response;
}


export const POST = withApiErrorReporting('POST /api/persona', postHandler, { getUserId: resolveReportingUserId });
export const DELETE = withApiErrorReporting('DELETE /api/persona', deleteHandler, { getUserId: resolveReportingUserId });
export const PATCH = withApiErrorReporting('PATCH /api/persona', patchHandler, { getUserId: resolveReportingUserId });
