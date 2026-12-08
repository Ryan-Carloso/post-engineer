import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import {
  emptyPersonaDefaultAccounts,
  getPersonaDefaultAccountsForPersonas,
} from '@/lib/persona-publishing-accounts';
import { isSocialProvider } from '@/lib/providers/registry';
import { resolveSlotMedia } from '@/lib/post-detail-media';
import {
  PIPELINE_ERROR_MAX,
  PIPELINE_LIST_LIMIT,
  PIPELINE_REASON_MAX,
  PIPELINE_DESCRIPTION_MAX,
  PIPELINE_SCRIPT_MAX,
  PIPELINE_TITLE_MAX,
  isPipelineStatus,
  resolvePublishInstant,
  scopesForStatusMove,
  type PipelineScope,
  type PipelineStatus,
} from '@/lib/pipeline-contract';
import type { PersonaGrant } from '@/lib/pipeline-permissions';
import { missingScope } from '@/lib/pipeline-permissions';
import { loadKeyName, loadKeyNames, loadNames, loadPersonaName } from '@/lib/pipeline-lookups';
import { scheduleAccountFields } from '@/lib/pipeline-schedule';
import { readyThumbnailUpload, thumbnailPreviewUrl } from '@/lib/pipeline-thumbnail';
import { SCHEDULE_ACCOUNT_COLUMNS } from '@/lib/contracts/providers';
import { PublishPlanError } from '@/lib/publisher/plan';
import { validateRequiredAccountFields, validateStoredPublishSlot } from '@/lib/publisher/required-fields';

export interface PipelineCaller {
  userId: string;
  isApiKey: boolean;
  keyId: string | null;
  grants: PersonaGrant[] | 'all';
  legacyScopes: readonly PipelineScope[] | null;
}

export interface PipelinePost {
  id: string;
  title: string | null;
  description: string | null;
  pipelineStatus: PipelineStatus;
  pipelineError: string | null;
  script: string | null;
  rejectedReason: string | null;
  slotAt: string;
  status: string;
  personaId: string | null;
  personaName: string | null;
  providers: string[];
  createdByKeyId: string | null;
  createdByKeyName: string | null;
  lastMovedByKeyName: string | null;
  mediaKind: string | null;
  mediaRef: string | null;
  mediaUrl: string | null;
  thumbnailUploadId: string | null;
  thumbnailUrl: string | null;
}

export type PipelineFailure =
  | { status: 400; error: string }
  | { status: 403; error: string }
  | { status: 403; error: string; code: 'missing_scope'; personaId: string; scope: PipelineScope }
  | { status: 404; error: string }
  | { status: 409; error: string }
  | { status: 500; error: string };

export type PipelineResult<T> = { ok: true; value: T } | { ok: false; failure: PipelineFailure };

function fail<T>(failure: PipelineFailure): PipelineResult<T> {
  return { ok: false, failure };
}

function scopeFailure(personaId: string, scope: PipelineScope): PipelineFailure {
  return {
    status: 403,
    error: `Missing scope ${scope} for persona ${personaId}.`,
    code: 'missing_scope',
    personaId,
    scope,
  };
}

function assertScopes(caller: PipelineCaller, personaId: string, scopes: readonly PipelineScope[]): PipelineFailure | null {
  if (!caller.isApiKey) return null;
  for (const scope of scopes) {
    if (caller.grants === 'all') {
      if (caller.legacyScopes !== null && !caller.legacyScopes.includes(scope)) return scopeFailure(personaId, scope);
      continue;
    }
    if (missingScope(caller.grants, personaId, scope)) return scopeFailure(personaId, scope);
  }
  return null;
}

function boundedText(value: unknown, max: number, label: string, required: boolean): { ok: true; value: string | null } | { ok: false; error: string } {
  if (value === undefined || value === null) {
    return required ? { ok: false, error: `${label} is required.` } : { ok: true, value: null };
  }
  if (typeof value !== 'string') return { ok: false, error: `${label} must be text.` };
  const trimmed = value.trim();
  if (trimmed.length === 0) return required ? { ok: false, error: `${label} is required.` } : { ok: true, value: null };
  if (trimmed.length > max) return { ok: false, error: `${label} is too long.` };
  return { ok: true, value: trimmed };
}

interface StoredPost {
  id: string;
  title: string | null;
  description: string | null;
  youtube_tags: string[] | null;
  youtube_privacy: string | null;
  pipeline_status: string | null;
  pipeline_error: string | null;
  script: string | null;
  rejected_reason: string | null;
  slot_at: string;
  status: string;
  schedule_id: string;
  created_by_api_key_id: string | null;
  updated_by_api_key_id: string | null;
  media_kind: string | null;
  media_ref: string | null;
  media_content_type: string | null;
  thumbnail_upload_id: string | null;
}

const PIPELINE_PREVIEW_STATUSES = new Set(['pending', 'ready', 'awaiting_approval']);

const POST_COLUMNS =
  'id, title, description, pipeline_status, pipeline_error, script, rejected_reason, slot_at, status, schedule_id, created_by_api_key_id, updated_by_api_key_id, media_kind, media_ref, media_content_type, thumbnail_upload_id, youtube_tags, youtube_privacy';

async function personaOfSchedule(
  supabase: SupabaseClient,
  userId: string,
  scheduleId: string,
): Promise<{ personaId: string | null; providers: string[]; row: Record<string, unknown> } | null> {
  const columns = ['id', 'persona_id', 'providers', 'pinterest_board_id', ...Object.values(SCHEDULE_ACCOUNT_COLUMNS)].join(', ');
  const { data, error } = await supabase
    .from('schedules')
    .select(columns)
    .eq('id', scheduleId)
    .eq('user_id', userId)
    .maybeSingle();
  if (error) {
    logger.error('[pipeline] schedule lookup failed', error);
    return null;
  }
  if (!data) return null;
  const row = data as unknown as Record<string, unknown>;
  const providers = Array.isArray(row.providers) ? row.providers.filter((item: unknown): item is string => typeof item === 'string') : [];
  return { personaId: typeof row.persona_id === 'string' ? row.persona_id : null, providers, row };
}

export async function createPipelinePost(
  supabase: SupabaseClient,
  caller: PipelineCaller,
  input: { personaId: string; title: string; description: string; pinterestBoardId?: string | null },
): Promise<PipelineResult<PipelinePost>> {
  const title = boundedText(input.title, PIPELINE_TITLE_MAX, 'title', true);
  if (!title.ok || title.value === null) return fail({ status: 400, error: title.ok ? 'title is required.' : title.error });
  const description = boundedText(input.description, PIPELINE_DESCRIPTION_MAX, 'description', true);
  if (!description.ok || description.value === null) {
    return fail({ status: 400, error: description.ok ? 'description is required.' : description.error });
  }
  const board = boundedText(input.pinterestBoardId, 100, 'pinterestBoardId', false);
  if (!board.ok) return fail({ status: 400, error: board.error });
  const denied = assertScopes(caller, input.personaId, ['scripts:create']);
  if (denied) return fail(denied);
  const owned = await supabase.from('personas').select('id, name').eq('id', input.personaId).eq('user_id', caller.userId).maybeSingle();
  if (owned.error) {
    logger.error('[pipeline] persona lookup failed', owned.error);
    return fail({ status: 500, error: 'Failed to create the pipeline post.' });
  }
  if (!owned.data) return fail({ status: 404, error: 'Persona not found.' });
  let accounts = emptyPersonaDefaultAccounts();
  try {
    const map = await getPersonaDefaultAccountsForPersonas(supabase, [input.personaId]);
    accounts = map.get(input.personaId) ?? accounts;
  } catch (error) {
    logger.error('[pipeline] persona accounts failed', error instanceof Error ? error : new Error('persona accounts failed'));
    return fail({ status: 500, error: 'Failed to create the pipeline post.' });
  }
  try {
    validateRequiredAccountFields({
      userId: caller.userId, personaId: input.personaId, accountIds: accounts,
      pinterestBoardId: board.value, title: title.value, description: description.value,
    });
  } catch (error) {
    if (error instanceof PublishPlanError) return fail({ status: 400, error: error.message });
    throw error;
  }
  const scheduleInsert = await supabase
    .from('schedules')
    .insert({
      user_id: caller.userId,
      persona_id: input.personaId,
      publish_mode: 'scheduled',
      pinterest_board_id: board.value,
      ...scheduleAccountFields(accounts),
    })
    .select('id')
    .single();
  if (scheduleInsert.error || !scheduleInsert.data) {
    logger.error('[pipeline] schedule insert failed', scheduleInsert.error);
    return fail({ status: 500, error: 'Failed to create the pipeline post.' });
  }
  const scheduleId = scheduleInsert.data.id as string;
  const now = new Date().toISOString();
  const postInsert = await supabase
    .from('scheduled_posts')
    .insert({
      schedule_id: scheduleId,
      user_id: caller.userId,
      slot_at: now,
      status: 'pending',
      title: title.value,
      description: description.value,
      pipeline_status: 'prompt',
      created_by_api_key_id: caller.isApiKey ? caller.keyId : null,
    })
    .select(POST_COLUMNS)
    .single();
  if (postInsert.error || !postInsert.data) {
    logger.error('[pipeline] post insert failed', postInsert.error);
    const removed = await supabase.from('schedules').delete().eq('id', scheduleId).eq('user_id', caller.userId);
    if (removed.error) logger.error('[pipeline] schedule cleanup failed', removed.error);
    return fail({ status: 500, error: 'Failed to create the pipeline post.' });
  }
  return {
    ok: true,
    value: toPost(postInsert.data as StoredPost, input.personaId, owned.data.name as string, accountsProviders(accounts), null, null, null, null),
  };
}

function accountsProviders(accounts: ReturnType<typeof emptyPersonaDefaultAccounts>): string[] {
  return Object.entries(accounts).flatMap(([provider, ids]) => (ids.length > 0 ? [provider] : []));
}

function toPost(
  row: StoredPost,
  personaId: string | null,
  personaName: string | null,
  providers: string[],
  keyName: string | null,
  movedByKeyName: string | null,
  mediaUrl: string | null,
  thumbnailUrl: string | null,
): PipelinePost {
  const status = isPipelineStatus(row.pipeline_status) ? row.pipeline_status : 'prompt';
  return {
    id: row.id,
    title: row.title,
    description: row.description ?? null,
    pipelineStatus: status,
    pipelineError: row.pipeline_error,
    script: row.script,
    rejectedReason: row.rejected_reason,
    slotAt: row.slot_at,
    status: row.status,
    personaId,
    personaName,
    providers,
    createdByKeyId: row.created_by_api_key_id,
    createdByKeyName: keyName,
    lastMovedByKeyName: movedByKeyName,
    mediaKind: row.media_kind,
    mediaRef: row.media_ref,
    mediaUrl,
    thumbnailUploadId: row.thumbnail_upload_id,
    thumbnailUrl,
  };
}

export interface StatusMove {
  status: PipelineStatus;
  script?: unknown;
  error?: unknown;
  reason?: unknown;
  uploadId?: unknown;
  thumbnailUploadId?: unknown;
  publishAt?: unknown;
  publishNow?: unknown;
}

function requiresApprovalFor(caller: PipelineCaller, personaId: string): boolean {
  if (caller.grants === 'all') return false;
  return caller.grants.find((item) => item.personaId === personaId)?.requiresApproval === true;
}

async function scheduledPatch(
  supabase: SupabaseClient,
  current: { row: StoredPost; scheduleRow: Record<string, unknown> },
  publishAt: unknown,
  publishNow: boolean,
  requiresApproval: boolean,
): Promise<PipelineResult<Record<string, unknown>>> {
  const when = resolvePublishInstant(current.row.slot_at, publishAt, publishNow, new Date());
  if (!when.ok) return fail({ status: 400, error: when.error });
  try {
    await validateStoredPublishSlot(supabase, current.row, current.scheduleRow);
  } catch (error) {
    if (error instanceof PublishPlanError) return fail({ status: 409, error: error.message });
    logger.error('[pipeline] scheduled validation failed', error instanceof Error ? error : new Error('validation failed'));
    return fail({ status: 500, error: 'Failed to update the pipeline post.' });
  }
  return { ok: true, value: { status: requiresApproval ? 'awaiting_approval' : 'ready', slot_at: when.value } };
}

export async function updatePipelinePost(
  supabase: SupabaseClient,
  caller: PipelineCaller,
  postId: string,
  move: StatusMove,
): Promise<PipelineResult<PipelinePost>> {
  const loaded = await loadOwned(supabase, caller.userId, postId);
  if (!loaded.ok) return loaded;
  const current = loaded.value;
  if (!isPipelineStatus(current.row.pipeline_status)) return fail({ status: 404, error: 'Pipeline post not found.' });
  const publishNow = move.publishNow === true;
  const rule = scopesForStatusMove(current.row.pipeline_status, move.status, publishNow);
  if (rule === null) return fail({ status: 409, error: 'That status change is not allowed.' });
  if (rule === 'session' && caller.isApiKey) return fail({ status: 403, error: 'Only the account owner can reject a pipeline post.' });
  const personaId = current.personaId;
  if (personaId === null) return fail({ status: 409, error: 'The pipeline post has no persona.' });
  if (rule !== 'session') {
    const denied = assertScopes(caller, personaId, rule);
    if (denied) return fail(denied);
  }
  const patch: Record<string, unknown> = { pipeline_status: move.status, updated_at: new Date().toISOString(), updated_by_api_key_id: caller.isApiKey ? caller.keyId : null };
  if (move.status === 'script_awaiting_approval') {
    const script = boundedText(move.script, PIPELINE_SCRIPT_MAX, 'script', true);
    if (!script.ok || script.value === null) return fail({ status: 400, error: script.ok ? 'script is required.' : script.error });
    patch.script = script.value;
  }
  if (move.status === 'prompt_failed') {
    const message = boundedText(move.error, PIPELINE_ERROR_MAX, 'error', true);
    if (!message.ok || message.value === null) return fail({ status: 400, error: message.ok ? 'error is required.' : message.error });
    patch.pipeline_error = message.value;
  }
  if (move.status === 'prompt') {
    patch.pipeline_error = null;
    patch.rejected_reason = null;
  }
  if (move.status === 'rejected') {
    const reason = boundedText(move.reason, PIPELINE_REASON_MAX, 'reason', false);
    if (!reason.ok) return fail({ status: 400, error: reason.error });
    patch.rejected_reason = reason.value;
  }
  if (move.status === 'video_awaiting_approval') {
    if (typeof move.uploadId !== 'string' || move.uploadId.trim() === '') {
      return fail({ status: 400, error: 'uploadId is required.' });
    }
    const media = await readyUpload(supabase, caller.userId, move.uploadId.trim());
    if (!media.ok) return media;
    patch.media_kind = 'upload';
    patch.media_ref = media.value.id;
    patch.media_content_type = media.value.contentType;
    const thumbnail = await readyThumbnailUpload(supabase, caller.userId, move.thumbnailUploadId);
    if (!thumbnail.ok) return fail(thumbnail.failure);
    patch.thumbnail_upload_id = thumbnail.uploadId;
  }
  if (move.status === 'scheduled') {
    const scheduled = await scheduledPatch(supabase, current, move.publishAt, publishNow, requiresApprovalFor(caller, personaId));
    if (!scheduled.ok) return scheduled;
    Object.assign(patch, scheduled.value);
  }
  const updated = await supabase
    .from('scheduled_posts')
    .update(patch)
    .eq('id', postId)
    .eq('user_id', caller.userId)
    .eq('pipeline_status', current.row.pipeline_status)
    .select(POST_COLUMNS)
    .maybeSingle();
  if (updated.error) {
    logger.error('[pipeline] status update failed', updated.error);
    return fail({ status: 500, error: 'Failed to update the pipeline post.' });
  }
  if (!updated.data) return fail({ status: 409, error: 'That status change is not allowed.' });
  const updatedRow = updated.data as StoredPost;
  const media = await resolveSlotMedia(supabase, updatedRow.id, caller.userId, updatedRow, PIPELINE_PREVIEW_STATUSES);
  const thumbnailUrl = await thumbnailPreviewUrl(supabase, caller.userId, updatedRow, PIPELINE_PREVIEW_STATUSES);
  const movedByKeyName = caller.isApiKey ? await loadKeyName(supabase, caller.userId, caller.keyId) : null;
  return { ok: true, value: toPost(updatedRow, personaId, current.personaName, current.providers, current.keyName, movedByKeyName, media?.url ?? null, thumbnailUrl) };
}

async function readyUpload(
  supabase: SupabaseClient,
  userId: string,
  uploadId: string,
): Promise<PipelineResult<{ id: string; contentType: string | null }>> {
  const { data, error } = await supabase
    .from('video_uploads')
    .select('id, status, detected_content_type, declared_content_type')
    .eq('id', uploadId)
    .eq('user_id', userId)
    .maybeSingle();
  if (error) {
    logger.error('[pipeline] upload lookup failed', error);
    return fail({ status: 500, error: 'Failed to update the pipeline post.' });
  }
  if (!data || data.status !== 'ready') return fail({ status: 404, error: 'Upload not found.' });
  const contentType = typeof data.detected_content_type === 'string'
    ? data.detected_content_type
    : typeof data.declared_content_type === 'string'
      ? data.declared_content_type
      : null;
  return { ok: true, value: { id: data.id as string, contentType } };
}

async function loadOwned(
  supabase: SupabaseClient,
  userId: string,
  postId: string,
): Promise<PipelineResult<{ row: StoredPost; personaId: string | null; personaName: string | null; providers: string[]; keyName: string | null; scheduleRow: Record<string, unknown> }>> {
  const { data, error } = await supabase
    .from('scheduled_posts')
    .select(POST_COLUMNS)
    .eq('id', postId)
    .eq('user_id', userId)
    .maybeSingle();
  if (error) {
    logger.error('[pipeline] post lookup failed', error);
    return fail({ status: 500, error: 'Failed to load the pipeline post.' });
  }
  if (!data || !isPipelineStatus(data.pipeline_status)) return fail({ status: 404, error: 'Pipeline post not found.' });
  const schedule = await personaOfSchedule(supabase, userId, data.schedule_id as string);
  if (schedule === null) return fail({ status: 500, error: 'Failed to load the pipeline post.' });
  const personaName = await loadPersonaName(supabase, userId, schedule.personaId);
  const keyName = await loadKeyName(supabase, userId, typeof data.created_by_api_key_id === 'string' ? data.created_by_api_key_id : null);
  return {
    ok: true,
    value: { row: data as StoredPost, personaId: schedule.personaId, personaName, providers: schedule.providers, keyName, scheduleRow: schedule.row },
  };
}

export async function listPipelinePosts(
  supabase: SupabaseClient,
  caller: PipelineCaller,
  filter: { personaId?: string; provider?: string },
): Promise<PipelineResult<{ posts: PipelinePost[]; truncated: boolean }>> {
  if (filter.provider !== undefined && !isSocialProvider(filter.provider)) {
    return fail({ status: 400, error: 'provider is unknown.' });
  }
  const { data, error } = await supabase
    .from('scheduled_posts')
    .select(POST_COLUMNS)
    .eq('user_id', caller.userId)
    .not('pipeline_status', 'is', null)
    .order('updated_at', { ascending: false })
    .order('id', { ascending: true })
    .limit(PIPELINE_LIST_LIMIT + 1);
  if (error) {
    logger.error('[pipeline] list failed', error);
    return fail({ status: 500, error: 'Failed to list pipeline posts.' });
  }
  const rows = (data ?? []) as StoredPost[];
  const truncated = rows.length > PIPELINE_LIST_LIMIT;
  const page = rows.slice(0, PIPELINE_LIST_LIMIT);
  const scheduleIds = [...new Set(page.map((row) => row.schedule_id))];
  const schedules = await loadSchedules(supabase, caller.userId, scheduleIds);
  if (!schedules.ok) return schedules;
  const personaIds = [...new Set([...schedules.value.values()].flatMap((item) => (item.personaId === null ? [] : [item.personaId])))];
  const names = await loadNames(supabase, caller.userId, personaIds);
  const keyIds = [...new Set(page.flatMap((row) => [row.created_by_api_key_id, row.updated_by_api_key_id]).filter((id): id is string => id !== null))];
  const keyNames = await loadKeyNames(supabase, caller.userId, keyIds);
  const posts: PipelinePost[] = [];
  for (const row of page) {
    if (!isPipelineStatus(row.pipeline_status)) continue;
    const schedule = schedules.value.get(row.schedule_id);
    const personaId = schedule?.personaId ?? null;
    if (caller.isApiKey && caller.grants !== 'all') {
      if (personaId === null || !caller.grants.some((grant) => grant.personaId === personaId)) continue;
    }
    if (filter.personaId !== undefined && personaId !== filter.personaId) continue;
    const providers = schedule?.providers ?? [];
    if (filter.provider !== undefined && !providers.includes(filter.provider)) continue;
    const media = await resolveSlotMedia(supabase, row.id, caller.userId, row, PIPELINE_PREVIEW_STATUSES);
    const thumbnailUrl = await thumbnailPreviewUrl(supabase, caller.userId, row, PIPELINE_PREVIEW_STATUSES);
    posts.push(toPost(row, personaId, personaId === null ? null : names.get(personaId) ?? null, providers, row.created_by_api_key_id === null ? null : keyNames.get(row.created_by_api_key_id) ?? null, row.updated_by_api_key_id === null ? null : keyNames.get(row.updated_by_api_key_id) ?? null, media?.url ?? null, thumbnailUrl));
  }
  return { ok: true, value: { posts, truncated } };
}

async function loadSchedules(
  supabase: SupabaseClient,
  userId: string,
  ids: string[],
): Promise<PipelineResult<Map<string, { personaId: string | null; providers: string[] }>>> {
  const map = new Map<string, { personaId: string | null; providers: string[] }>();
  if (ids.length === 0) return { ok: true, value: map };
  const { data, error } = await supabase.from('schedules').select('id, persona_id, providers').eq('user_id', userId).in('id', ids);
  if (error) {
    logger.error('[pipeline] schedules failed', error);
    return fail({ status: 500, error: 'Failed to list pipeline posts.' });
  }
  for (const row of data ?? []) {
    const providers = Array.isArray(row.providers) ? row.providers.filter((item: unknown): item is string => typeof item === 'string') : [];
    map.set(row.id as string, { personaId: typeof row.persona_id === 'string' ? row.persona_id : null, providers });
  }
  return { ok: true, value: map };
}
