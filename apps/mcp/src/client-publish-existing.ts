import type { PostEngineerClient } from './client.js';
import type {
  DirectPublishAccountResult,
  PublishExistingInput,
  PublishExistingResult,
  PublishExistingWarning,
} from './client-types.js';
import { isRecord, narrowDirectPublishAccountResult } from './direct-publish-narrowing.js';
import { AccountNeedsReconnectWarningSchema, NearDuplicateCopyWarningSchema } from './contracts/schedule-warnings.js';

const PUBLISH_EXISTING_TIMEOUT_MS = 120_000;

function narrowWarning(item: unknown): PublishExistingWarning[] {
  const reconnect = AccountNeedsReconnectWarningSchema.safeParse(item);
  if (reconnect.success) return [reconnect.data];
  const nearDuplicate = NearDuplicateCopyWarningSchema.safeParse(item);
  return nearDuplicate.success ? [nearDuplicate.data] : [];
}

function warningsField(value: unknown): { warnings?: PublishExistingWarning[] } {
  if (!Array.isArray(value)) return {};
  const warnings = value.flatMap(narrowWarning);
  return warnings.length > 0 ? { warnings } : {};
}

function narrowScheduledSlot(value: unknown): { id: string; slot_at: string; title: string; status: string } | null {
  if (!isRecord(value)) return null;
  if (typeof value.id !== 'string' || typeof value.slot_at !== 'string' || typeof value.title !== 'string') return null;
  return { id: value.id, slot_at: value.slot_at, title: value.title, status: typeof value.status === 'string' ? value.status : 'ready' };
}

function isSlot(value: unknown): value is { id: string; slotAt: string; status: string } {
  return isRecord(value) && typeof value.id === 'string' && typeof value.slotAt === 'string' && typeof value.status === 'string';
}

function narrowPublishExistingResult(value: unknown): PublishExistingResult {
  if (!isRecord(value) || (value.mode !== 'scheduled' && value.mode !== 'asap')) {
    throw new Error('Malformed publish-existing response from the API.');
  }
  if (value.mode === 'scheduled') {
    if (
      value.success !== true ||
      !isRecord(value.schedule) ||
      typeof value.schedule.id !== 'string' ||
      !Array.isArray(value.slots) ||
      value.slots.some((slot) => narrowScheduledSlot(slot) === null)
    ) {
      throw new Error('Malformed publish-existing response from the API.');
    }
    return {
      mode: 'scheduled',
      success: true,
      replayed: value.replayed === true,
      scheduleId: value.schedule.id,
      slots: value.slots.map((slot) => narrowScheduledSlot(slot) as { id: string; slot_at: string; title: string; status: string }),
      ...warningsField(value.warnings),
    };
  }
  if (value.mode === 'asap' && value.status === 'queued') {
    if (!isSlot(value.slot)) throw new Error('Malformed publish-existing response from the API.');
    return {
      mode: 'asap',
      success: true,
      replayed: value.replayed === true,
      held: false,
      queued: true,
      slot: { id: value.slot.id, slotAt: value.slot.slotAt, status: value.slot.status },
      ...warningsField(value.warnings),
    };
  }
  if (value.mode === 'asap' && value.approvalRequired === true) {
    if (
      !isRecord(value.slot) ||
      typeof value.slot.id !== 'string' ||
      typeof value.slot.slotAt !== 'string' ||
      typeof value.slot.status !== 'string'
    ) {
      throw new Error('Malformed publish-existing response from the API.');
    }
    return {
      mode: 'asap',
      success: true,
      replayed: value.replayed === true,
      held: true,
      approvalRequired: true,
      slot: { id: value.slot.id, slotAt: value.slot.slotAt, status: value.slot.status },
      ...warningsField(value.warnings),
    };
  }
  if (value.mode === 'asap' && value.approvalRequired === false) {
    if (
      !isRecord(value.slot) ||
      typeof value.slot.id !== 'string' ||
      typeof value.slot.slotAt !== 'string' ||
      typeof value.slot.status !== 'string'
    ) {
      throw new Error('Malformed publish-existing response from the API.');
    }
    return {
      mode: 'asap',
      success: true,
      replayed: value.replayed === true,
      held: false,
      approvalRequired: false,
      slot: { id: value.slot.id, slotAt: value.slot.slotAt, status: value.slot.status },
      ...warningsField(value.warnings),
    };
  }
  if (
    typeof value.mediaKind !== 'string' ||
    !['upload', 'image'].includes(value.mediaKind) ||
    !Array.isArray(value.publishes) ||
    typeof value.logId !== 'string'
  ) {
    throw new Error('Malformed publish-existing response from the API.');
  }
  const publishes: Array<{ provider: string; success: boolean; results: DirectPublishAccountResult[] }> = [];
  for (const publish of value.publishes) {
    if (!isRecord(publish) || typeof publish.provider !== 'string' || !Array.isArray(publish.results)) {
      throw new Error('Malformed publish-existing response from the API.');
    }
    publishes.push({
      provider: publish.provider,
      success: publish.success === true,
      results: publish.results.map(narrowDirectPublishAccountResult),
    });
  }
  return {
    mode: 'asap',
    success: value.success === true,
    replayed: value.replayed === true,
    held: false,
    mediaKind: value.mediaKind as 'upload' | 'image',
    publishes,
    logId: value.logId,
    ...warningsField(value.warnings),
  };
}

export async function publishExisting(
  client: PostEngineerClient,
  input: PublishExistingInput,
): Promise<PublishExistingResult> {
  const providers = Object.keys(input.accounts);
  const publishing: Record<string, unknown> = { mode: input.mode, providers, accounts: input.accounts };
  if (input.mode === 'scheduled') {
    publishing.schedule = { publishAt: input.publishAt, timezone: input.timezone };
  }
  if (input.boardId !== undefined) publishing.pinterestBoardId = input.boardId;
  const body: Record<string, unknown> = {
    media: input.media,
    title: input.title,
    description: input.description,
    publishing,
    idempotencyKey: input.idempotencyKey,
  };
  body.personaId = input.personaId;
  if (input.tags !== undefined) body.tags = input.tags;
  if (input.privacyStatus !== undefined) body.privacyStatus = input.privacyStatus;
  if (input.caption !== undefined) body.caption = input.caption;
  if (input.firstComment !== undefined) body.firstComment = input.firstComment;
  if (input.promptVersionId !== undefined) body.promptVersionId = input.promptVersionId;
  if (input.thumbnailUploadId !== undefined) body.thumbnailUploadId = input.thumbnailUploadId;
  if (input.scriptId !== undefined) body.scriptId = input.scriptId;

  const result: unknown = await client.request(
    '/api/media/publish-existing',
    { method: 'POST', headers: client.getHeaders(), body: JSON.stringify(body) },
    'publish existing media',
    PUBLISH_EXISTING_TIMEOUT_MS,
  );
  return narrowPublishExistingResult(result);
}
