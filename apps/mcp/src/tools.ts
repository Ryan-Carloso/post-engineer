import { z } from 'zod';
import { presentScheduleList } from './response-shape.js';
import { listSchedulePage } from './schedule-page.js';
import { resolveWantedPersona } from './tools-posts.js';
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
import type { PublicAccountItem } from './contracts/accounts.js';
import { accountImageSources, personaImageSources } from './image-sources.js';
import { handleLibraryCall, type McpToolResponse } from './tools-call.js';
import { apiErrorBody, getErrorMessage, ApiError } from './errors.js';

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
    'personas_write',
    'create',
    async () => client.createPersona(CreatePersonaSchema.parse(args)),
    'Persona created successfully',
  );
}

export async function handleListPersonas(
  client: PostEngineerClient
): Promise<McpToolResponse> {
  return handleLibraryCall(
    'personas',
    'list',
    () => client.listPersonas(),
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
    'accounts',
    'list',
    async () => {
      const listing = await client.listSocialAccounts();
      const fresh = listing.refreshPending
        ? await client.listSocialAccounts({ refresh: true }).catch(() => listing)
        : listing;
      const kept =
        options.provider === undefined
          ? fresh.accounts
          : fresh.accounts.filter((account) => account.provider === options.provider);
      return {
        ...fresh,
        accounts: kept.map((account) => ({
          accountId: (account as { recordId?: string }).recordId ?? (account as { id?: string }).id ?? '',
          ...account,
        })),
      };
    },
    undefined,
    (listing) => accountImageSources(listing.accounts),
    { baseUrl: client.baseUrl, maxImages: 20 },
  );
}

export async function handleListSchedules(
  client: PostEngineerClient,
  args: unknown = {},
): Promise<McpToolResponse> {
  const parsed = ListSchedulesSchema.safeParse(args);
  if (!parsed.success) {
    const message = parsed.error.issues.map((issue) => issue.message).join('; ');
    return { content: [{ type: 'text', text: `Error in schedules · list: ${message}` }], isError: true };
  }
  const { persona: wanted, limit, before } = parsed.data;
  return handleLibraryCall('schedules', 'list', async () => {
    let personasError: unknown = null;
    const listedNames = Promise.resolve()
      .then(() => client.listPersonas())
      .then((listing) => new Map(listing.personas.map((persona) => [persona.id, persona.name])))
      .catch((error: unknown) => {
        personasError = error;
        return new Map<string, string>();
      });
    const only = wanted === undefined ? undefined : resolveWantedPersona(wanted, await listedNames, personasError);
    const [page, names] = await Promise.all([
      listSchedulePage(client, { limit, before, personaId: only?.personaId }),
      listedNames,
    ]);
    const { schedules, total, ...listing } = presentScheduleList(page);
    return {
      ...listing,
      schedules: schedules.map((schedule) => {
        const personaId = 'personaId' in schedule ? schedule.personaId : null;
        const persona = typeof personaId === 'string' ? names.get(personaId) : undefined;
        return persona === undefined ? schedule : { ...schedule, persona };
      }),
      schedulesTotal: total,
      ...only,
    };
  });
}

export { handleCancelSchedule } from './schedule-cancel.js';

export async function handleGetSlot(
  client: PostEngineerClient,
  args: z.infer<typeof GetSlotSchema>
): Promise<McpToolResponse> {
  try {
    const presented = presentSlotDetail(await client.getSlot(args.postId));
    const post = presented.post;
    const retryPart = post.retryNotice === null ? '' : ` ${post.retryNotice}`;
    const humanSummary = `Post ${post.postId}: "${post.title ?? '(untitled)'}" — ${post.status}, publishing at ${post.publishAt}.${retryPart}${noticeSummary(post.userNotices)}${failureSummary(post.providerFailures)}`;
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
            text: `Error in schedules · get_slot: ${JSON.stringify(apiErrorBody(error, 'schedules', 'get_slot'))}`,
          },
        ],
        isError: true,
      };
    }
    return {
      content: [
        {
          type: 'text',
          text: `Error in schedules · get_slot: ${getErrorMessage(error)}`,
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
      content: [{ type: 'text', text: `Error in schedules_write · update_slot_title: ${parsed.error.issues.map((issue) => issue.message).join('; ')}` }],
      isError: true,
    };
  }
  try {
    const result = await client.updateSlotTitle(args.postId, args.title, args.firstComment);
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
          text: `Post ${args.postId} ${changed}.\n${JSON.stringify(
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
            text: `Error in schedules_write · update_slot_title: ${JSON.stringify(apiErrorBody(error, 'schedules_write', 'update_slot_title'))}`,
          },
        ],
        isError: true,
      };
    }
    return {
      content: [
        {
          type: 'text',
          text: `Error in schedules_write · update_slot_title: ${getErrorMessage(error)}`,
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
    'schedules_write',
    'delete_slot',
    () => client.deleteSlot(args.postId),
    `Post ${args.postId} deleted`,
  );
}

export async function handleRetrySlot(
  client: PostEngineerClient,
  args: z.infer<typeof RetrySlotSchema>
): Promise<McpToolResponse> {
  return handleLibraryCall(
    'schedules_write',
    'retry_slot',
    () => client.retrySlot(args.postId),
    `Post ${args.postId} queued for a retry: the accounts that failed publish again shortly`,
  );
}

export async function handleRetrySlotDispatch(
  client: PostEngineerClient,
  args: z.infer<typeof RetrySlotDispatchSchema>
): Promise<McpToolResponse> {
  return handleLibraryCall(
    'schedules_write',
    'retry_dispatch',
    () => client.retrySlotDispatch(args.postId),
    `Post ${args.postId} is scheduled again: its wake-up is set`,
  );
}

export async function handleReplaceSlotMedia(
  client: PostEngineerClient,
  args: z.infer<typeof ReplaceSlotMediaSchema>
): Promise<McpToolResponse> {
  return handleLibraryCall(
    'schedules_write',
    'replace_media',
    () => client.replaceSlotMedia(args.postId, args.uploadId),
    `Post ${args.postId} now uses the new upload and is queued again as ready`,
  );
}

export async function handleResyncNativeSlot(
  client: PostEngineerClient,
  args: z.infer<typeof ResyncNativeSlotSchema>
): Promise<McpToolResponse> {
  return handleLibraryCall(
    'schedules_write',
    'resync_native',
    () => client.resyncNativeSlot(args.postId, args.provider, args.accountId),
    `Post ${args.postId}: the ${args.provider} item was removed and the post uploads again with the current title, text and time`,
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
          text: `Persona ${args.personaId} deleted: the persona, all its schedules and slots, and its photo are gone. Stored videos and images no other post uses are being deleted.`,
        },
      ],
    };
  } catch (error) {
    if (error instanceof ApiError && error.code !== null) {
      return {
        content: [
          {
            type: 'text',
            text: `Error in personas_write · delete: ${JSON.stringify(apiErrorBody(error, 'personas_write', 'delete'))}`,
          },
        ],
        isError: true,
      };
    }
    return {
      content: [
        {
          type: 'text',
          text: `Error in personas_write · delete: ${getErrorMessage(error)}`,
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
    const { stillScheduled } = await client.disconnectAccount(args.provider, args.providerAccountId);
    const remaining = stillScheduled === undefined
      ? ''
      : ` ${args.provider} did not cancel these scheduled posts, and they go public unless the user deletes them there: ${stillScheduled.join(', ')}.`;
    return {
      content: [
        {
          type: 'text',
          text: `Account ${args.providerAccountId} (${args.provider}) disconnected.${remaining}`,
        },
      ],
    };
  } catch (error) {
    if (error instanceof ApiError && error.code !== null) {
      return {
        content: [
          {
            type: 'text',
            text: `Error in accounts_write · disconnect: ${JSON.stringify(apiErrorBody(error, 'accounts_write', 'disconnect'))}`,
          },
        ],
        isError: true,
      };
    }
    return {
      content: [
        {
          type: 'text',
          text: `Error in accounts_write · disconnect: ${getErrorMessage(error)}`,
        },
      ],
      isError: true,
    };
  }
}

export { handleLibraryCall } from './tools-call.js';

export async function handlePublishVideoDirect(
  client: PostEngineerClient,
  args: z.infer<typeof PublishVideoDirectSchema>
): Promise<McpToolResponse> {
  const parsed = PublishVideoDirectSchema.safeParse(args);
  if (!parsed.success) {
    return {
      content: [{ type: 'text', text: 'Error in publish_video · from_file: ' + parsed.error.issues.map((issue) => `${issue.path.join('.') || '(input)'}: ${issue.message}`).join('; ') }],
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
            text: `Error in publish_video · from_file: ${JSON.stringify(apiErrorBody(error, 'publish_video', 'from_file'))}`,
          },
        ],
        isError: true,
      };
    }
    return {
      content: [
        {
          type: 'text',
          text: `Error in publish_video · from_file: ${getErrorMessage(error)}`,
        },
      ],
      isError: true,
    };
  }
}
