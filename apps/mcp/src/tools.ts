import { z } from 'zod';
import { presentScheduleList } from './response-shape.js';
import { noticeSummary } from './publish-notices.js';
import { queuedPublishText } from './queued-publish.js';
import {
  CancelScheduleSchema,
  CancelScheduleShape,
  DeleteSlotSchema,
  DeleteSlotShape,
  GetSlotSchema,
  GetSlotShape,
  ListPostsSchema,
  ListPostsShape,
  ListSchedulesSchema,
  ListSchedulesShape,
  RetrySlotDispatchSchema,
  RetrySlotDispatchShape,
  RetrySlotSchema,
  RetrySlotShape,
  ReplaceSlotMediaSchema,
  ReplaceSlotMediaShape,
  ResyncNativeSlotSchema,
  ResyncNativeSlotShape,
  UpdateSlotTitleSchema,
  UpdateSlotTitleShape,
} from './schedule-shapes.js';
import { DisconnectAccountSchema, DisconnectAccountShape } from './account-shapes.js';
import { PublishVideoDirectSchema, PublishVideoDirectShape } from './publish-direct-shape.js';
export {
  CancelScheduleSchema,
  CancelScheduleShape,
  DeleteSlotSchema,
  DeleteSlotShape,
  DisconnectAccountSchema,
  DisconnectAccountShape,
  GetSlotSchema,
  GetSlotShape,
  ListPostsSchema,
  ListPostsShape,
  ListSchedulesShape,
  PublishVideoDirectSchema,
  PublishVideoDirectShape,
  RetrySlotDispatchSchema,
  RetrySlotDispatchShape,
  RetrySlotSchema,
  RetrySlotShape,
  ReplaceSlotMediaSchema,
  ReplaceSlotMediaShape,
  ResyncNativeSlotSchema,
  ResyncNativeSlotShape,
  UpdateSlotTitleSchema,
  UpdateSlotTitleShape,
};
import type { PostEngineerClient } from './client.js';
import { handleLibraryCall, type McpToolResponse } from './tools-call.js';
import { getErrorMessage, ApiError } from './errors.js';
import { CreatePersonaSchema } from './persona-create.js';
import { presentSlotDetail } from './slot-detail-present.js';
import { jsonText } from './tools-call.js';
export { CreatePersonaShape, CreatePersonaSchema } from './persona-create.js';

export type { McpToolResponse } from './tools-call.js';

export { UpdatePersonaSchema, handleUpdatePersona } from './persona-update.js';
export { ConnectAccountSchema, handleConnectAccount } from './connect-account.js';

export async function handleCreatePersona(
  client: PostEngineerClient,
  args: z.infer<typeof CreatePersonaSchema>
): Promise<McpToolResponse> {
  return handleLibraryCall(
    async () => client.createPersona(CreatePersonaSchema.parse(args)),
    'creating persona',
    'Persona created successfully'
  );
}

export async function handleListPersonas(
  client: PostEngineerClient
): Promise<McpToolResponse> {
  return handleLibraryCall(() => client.listPersonas(), 'listing personas');
}

export async function handleListSocialAccounts(
  client: PostEngineerClient
): Promise<McpToolResponse> {
  return handleLibraryCall(async () => {
    const listing = await client.listSocialAccounts();
    const fresh = listing.refreshPending ? await client.listSocialAccounts({ refresh: true }).catch(() => listing) : listing;
    return {
      ...fresh,
      accounts: fresh.accounts.map((account) => ({
        accountId: (account as { recordId?: string }).recordId ?? (account as { id?: string }).id ?? '',
        ...account,
      })),
    };
  }, 'listing social accounts');
}

export async function handleListSchedules(
  client: PostEngineerClient,
  args: unknown = {},
): Promise<McpToolResponse> {
  const parsed = ListSchedulesSchema.safeParse(args);
  if (!parsed.success) {
    const message = parsed.error.issues.map((issue) => issue.message).join('; ');
    return { content: [{ type: 'text', text: `Error listing schedules: ${message}` }], isError: true };
  }
  const wanted = parsed.data.persona;
  return handleLibraryCall(async () => {
    const personas =
      typeof client.listPersonas === 'function' ? Promise.resolve(client.listPersonas()).catch(() => null) : null;
    const [raw, personaListing] = await Promise.all([client.listSchedules(), personas]);
    const names = new Map((personaListing?.personas ?? []).map((persona) => [persona.id, persona.name]));
    const listing = presentScheduleList(raw) as unknown as Record<string, unknown> & { schedules?: Record<string, unknown>[] };
    for (const schedule of listing.schedules ?? []) {
      const personaId = schedule.personaId;
      const name = typeof personaId === 'string' ? names.get(personaId) : undefined;
      if (name !== undefined) schedule.persona = name;
    }
    listing.schedulesTotal = (listing.schedules ?? []).length;
    if (wanted === undefined) return listing;
    const match = [...names].find(([id, name]) => id === wanted || name.toLowerCase() === wanted.toLowerCase());
    if (match === undefined) {
      throw new Error(
        `unknown persona "${wanted}". personas (action: list) shows them: ${[...names.values()].join(', ') || 'none yet'}.`,
      );
    }
    const kept = (listing.schedules ?? []).filter((schedule) => schedule.personaId === match[0]);
    return { ...listing, schedules: kept, persona: match[1], personaId: match[0], schedulesTotal: kept.length };
  }, 'listing schedules');
}

export async function handleCancelSchedule(
  client: PostEngineerClient,
  args: z.infer<typeof CancelScheduleSchema>
): Promise<McpToolResponse> {
  return handleLibraryCall(
    () => client.cancelSchedule(args.scheduleId),
    'cancelling schedule',
    (result) =>
      result.cancelledSlotIds.length === 0
        ? 'Schedule cancelled, but it had no unpublished slot left: a post already publishing or published is not recalled'
        : `Schedule cancelled: ${result.cancelledSlotIds.length} unpublished slot(s) removed`,
  );
}

export async function handleGetSlot(
  client: PostEngineerClient,
  args: z.infer<typeof GetSlotSchema>
): Promise<McpToolResponse> {
  try {
    const presented = presentSlotDetail(await client.getSlot(args.slotId));
    const slot = presented.slot;
    const humanSummary = `Slot ${slot.slotId}: "${slot.title ?? '(untitled)'}" — ${slot.status}, scheduled for ${slot.slotAt}.${noticeSummary(slot.userNotices)}`;
    return {
      content: [
        {
          type: 'text',
          text: `${humanSummary}\n${jsonText(presented)}`,
        },
      ],
    };
  } catch (error) {
    if (error instanceof ApiError && error.code !== null) {
      return {
        content: [
          {
            type: 'text',
            text: `Error getting slot: ${JSON.stringify({
              code: error.code,
              message: sanitizeEngineError(getErrorMessage(error)),
              field: error.field,
            })}`,
          },
        ],
        isError: true,
      };
    }
    return {
      content: [
        {
          type: 'text',
          text: `Error getting slot: ${getErrorMessage(error)}`,
        },
      ],
      isError: true,
    };
  }
}

export async function handleUpdateSlotTitle(
  client: PostEngineerClient,
  args: z.infer<typeof UpdateSlotTitleSchema>
): Promise<McpToolResponse> {
  const parsed = UpdateSlotTitleSchema.safeParse(args);
  if (!parsed.success) {
    return {
      content: [{ type: 'text', text: `Error updating slot title: ${parsed.error.issues.map((issue) => issue.message).join('; ')}` }],
      isError: true,
    };
  }
  try {
    const result = await client.updateSlotTitle(args.slotId, args.title, args.firstComment);
    const title = result.title ?? args.title;
    const firstComment = result.firstComment ?? args.firstComment;
    const changed = [
      ...(args.title === undefined ? [] : [`title updated to "${title}"`]),
      ...(args.firstComment === undefined ? [] : [`first comment set to "${firstComment}"`]),
    ].join(', ');
    return {
      content: [
        {
          type: 'text',
          text: `Slot ${args.slotId} ${changed}.\n${JSON.stringify(
            {
              success: true,
              ...(args.title === undefined ? {} : { title }),
              ...(args.firstComment === undefined ? {} : { firstComment }),
            },
            null,
            2,
          )}`,
        },
      ],
    };
  } catch (error) {
    if (error instanceof ApiError && error.code !== null) {
      return {
        content: [
          {
            type: 'text',
            text: `Error updating slot title: ${JSON.stringify({
              code: error.code,
              message: sanitizeEngineError(getErrorMessage(error)),
              field: error.field,
            })}`,
          },
        ],
        isError: true,
      };
    }
    return {
      content: [
        {
          type: 'text',
          text: `Error updating slot title: ${getErrorMessage(error)}`,
        },
      ],
      isError: true,
    };
  }
}

export async function handleDeleteSlot(
  client: PostEngineerClient,
  args: z.infer<typeof DeleteSlotSchema>
): Promise<McpToolResponse> {
  return handleLibraryCall(
    () => client.deleteSlot(args.slotId),
    'deleting slot',
    `Slot ${args.slotId} deleted`
  );
}

export async function handleRetrySlot(
  client: PostEngineerClient,
  args: z.infer<typeof RetrySlotSchema>
): Promise<McpToolResponse> {
  return handleLibraryCall(
    () => client.retrySlot(args.slotId),
    'retrying slot',
    `Slot ${args.slotId} queued for a retry: the accounts that failed publish again shortly`
  );
}

export async function handleRetrySlotDispatch(
  client: PostEngineerClient,
  args: z.infer<typeof RetrySlotDispatchSchema>
): Promise<McpToolResponse> {
  return handleLibraryCall(
    () => client.retrySlotDispatch(args.slotId),
    'setting the wake-up',
    `Slot ${args.slotId} is scheduled again: its wake-up is set`
  );
}

export async function handleReplaceSlotMedia(
  client: PostEngineerClient,
  args: z.infer<typeof ReplaceSlotMediaSchema>
): Promise<McpToolResponse> {
  return handleLibraryCall(
    () => client.replaceSlotMedia(args.slotId, args.uploadId),
    'replacing slot media',
    `Slot ${args.slotId} now uses the new upload and is queued again as ready`
  );
}

export async function handleResyncNativeSlot(
  client: PostEngineerClient,
  args: z.infer<typeof ResyncNativeSlotSchema>
): Promise<McpToolResponse> {
  return handleLibraryCall(
    () => client.resyncNativeSlot(args.slotId, args.provider, args.accountId),
    'rescheduling the post on the network',
    `Slot ${args.slotId}: the ${args.provider} item was removed and the post uploads again with the current title, text and time`
  );
}

export async function handleDeletePersona(
  client: PostEngineerClient,
  args: { personaId: string },
): Promise<McpToolResponse> {
  try {
    await client.deletePersona(args.personaId);
    return {
      content: [
        {
          type: 'text',
          text: `Persona ${args.personaId} deleted: the persona, all its schedules and slots, and its photo are gone.`,
        },
      ],
    };
  } catch (error) {
    if (error instanceof ApiError && error.code !== null) {
      return {
        content: [
          {
            type: 'text',
            text: `Error deleting persona: ${JSON.stringify({
              code: error.code,
              message: sanitizeEngineError(getErrorMessage(error)),
              field: error.field,
            })}`,
          },
        ],
        isError: true,
      };
    }
    return {
      content: [
        {
          type: 'text',
          text: `Error deleting persona: ${getErrorMessage(error)}`,
        },
      ],
      isError: true,
    };
  }
}

export async function handleDisconnectAccount(
  client: PostEngineerClient,
  args: z.infer<typeof DisconnectAccountSchema>
): Promise<McpToolResponse> {
  try {
    await client.disconnectAccount(args.provider, args.providerAccountId);
    return {
      content: [
        {
          type: 'text',
          text: `Account ${args.providerAccountId} (${args.provider}) disconnected.`,
        },
      ],
    };
  } catch (error) {
    if (error instanceof ApiError && error.code !== null) {
      return {
        content: [
          {
            type: 'text',
            text: `Error disconnecting account: ${JSON.stringify({
              code: error.code,
              message: sanitizeEngineError(getErrorMessage(error)),
              field: error.field,
            })}`,
          },
        ],
        isError: true,
      };
    }
    return {
      content: [
        {
          type: 'text',
          text: `Error disconnecting account: ${getErrorMessage(error)}`,
        },
      ],
      isError: true,
    };
  }
}

export { handleLibraryCall } from './tools-call.js';

export function sanitizeEngineError(error: string): string {
  return error
    .replace(/\bBearer\s+[^\s]+/gi, 'Bearer [redacted]')
    .replace(/(https?:\/\/)[^\s/@]+@/gi, '$1[redacted]@')
    .replace(/([?&](?:api[_-]?key|access[_-]?token|token)=)[^\s&]+/gi, '$1[redacted]')
    .replace(/\bsk-[A-Za-z0-9_-]{20,}/g, '[redacted]');
}

export async function handlePublishVideoDirect(
  client: PostEngineerClient,
  args: z.infer<typeof PublishVideoDirectSchema>
): Promise<McpToolResponse> {
  const parsed = PublishVideoDirectSchema.safeParse(args);
  if (!parsed.success) {
    return {
      content: [{ type: 'text', text: 'Error publishing video: ' + parsed.error.issues.map((issue) => `${issue.path.join('.') || '(input)'}: ${issue.message}`).join('; ') }],
      isError: true,
    };
  }
  try {
    const result = await client.publishVideoDirect({
      personaId: parsed.data.personaId,
      provider: args.provider,
      videoPath: args.videoPath,
      accountIds: args.accountIds,
      title: args.title,
      description: args.description,
      tags: args.tags,
      privacyStatus: args.privacyStatus,
      caption: args.caption, boardId: args.boardId, firstComment: args.firstComment,
    });
    return { content: [{ type: 'text', text: queuedPublishText(result) }] };
  } catch (error) {
    if (error instanceof ApiError && error.code !== null) {
      return {
        content: [
          {
            type: 'text',
            text: `Error publishing video: ${JSON.stringify({
              code: error.code,
              message: sanitizeEngineError(getErrorMessage(error)),
              field: error.field,
            })}`,
          },
        ],
        isError: true,
      };
    }
    return {
      content: [
        {
          type: 'text',
          text: `Error publishing video: ${getErrorMessage(error)}`,
        },
      ],
      isError: true,
    };
  }
}
