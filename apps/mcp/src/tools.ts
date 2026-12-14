import { z } from 'zod';
import { failureSummary, noticeSummary } from './publish-notices.js';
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
import type { PublicAccountItem } from './contracts/accounts.js';
import { accountImageSources, personaImageSources } from './image-sources.js';
import { handleLibraryCall, type McpToolResponse } from './tools-call.js';
import { getErrorMessage, ApiError } from './errors.js';
import { CreatePersonaSchema } from './persona-create.js';
import { presentSlotDetail } from './slot-detail-present.js';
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
  return handleLibraryCall(
    () => client.listPersonas(),
    'listing personas',
    undefined,
    (listing) => personaImageSources(listing.personas),
    { baseUrl: client.baseUrl, maxImages: 10 },
  );
}

export async function handleListSocialAccounts(
  client: PostEngineerClient,
  options: { provider?: PublicAccountItem['provider'] } = {},
): Promise<McpToolResponse> {
  return handleLibraryCall(
    async () => {
      const listing = await client.listSocialAccounts();
      const resolved = listing.refreshPending
        ? await client.listSocialAccounts({ refresh: true }).catch(() => listing)
        : listing;
      if (options.provider === undefined) return resolved;
      return {
        ...resolved,
        accounts: resolved.accounts.filter((account) => account.provider === options.provider),
      };
    },
    'listing social accounts',
    undefined,
    (listing) => accountImageSources(listing.accounts),
    { baseUrl: client.baseUrl, maxImages: 20 },
  );
}

export async function handleListSchedules(
  client: PostEngineerClient
): Promise<McpToolResponse> {
  return handleLibraryCall(() => client.listSchedules(), 'listing schedules');
}

export async function handleCancelSchedule(
  client: PostEngineerClient,
  args: z.infer<typeof CancelScheduleSchema>
): Promise<McpToolResponse> {
  return handleLibraryCall(() => client.cancelSchedule(args.scheduleId), 'cancelling schedule', 'Schedule cancelled successfully');
}

export async function handleGetSlot(
  client: PostEngineerClient,
  args: z.infer<typeof GetSlotSchema>
): Promise<McpToolResponse> {
  try {
    const presented = presentSlotDetail(await client.getSlot(args.slotId));
    const slot = presented.slot;
    const humanSummary = `Slot ${slot.id}: "${slot.title ?? '(untitled)'}" — ${slot.status}, scheduled for ${slot.slotAt}.${noticeSummary(slot.userNotices)}${failureSummary(slot.providerFailures)}`;
    return {
      content: [
        {
          type: 'text',
          text: `${humanSummary}\n${JSON.stringify(presented, null, 2)}`,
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
