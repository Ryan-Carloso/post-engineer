import { createHash } from 'node:crypto';
import type { PostEngineerClient } from './client.js';
import { ApiError, getErrorMessage } from './errors.js';
import { handleLibraryCall, jsonText, type McpToolResponse } from './tools-call.js';
import type { ResponseOf } from './contracts/endpoint.js';
import { getCancelSchedulePreview as getCancelSchedulePreviewContract } from './contracts/schedule.js';

type CancelPreview = ResponseOf<typeof getCancelSchedulePreviewContract>;

/** The token binds the confirmation to the schedule as the preview saw it: any move changes it. */
export function cancelToken(scheduleId: string, preview: CancelPreview): string {
  const stable = { scheduleId, counts: preview.counts };
  return createHash('sha256').update(JSON.stringify(stable)).digest('hex').slice(0, 16);
}

function postLine(post: CancelPreview['posts'][number]): string {
  const title = post.title === null ? '' : ` "${post.title}"`;
  return `- postId ${post.id} at ${post.slotAt} (${post.status})${title}`;
}

function keptSentence(preview: CancelPreview): string {
  const kept = [
    preview.counts.publishing === 0 ? '' : `${preview.counts.publishing} publishing`,
    preview.counts.published === 0 ? '' : `${preview.counts.published} published`,
    preview.counts.failed === 0 ? '' : `${preview.counts.failed} failed`,
    preview.counts.expired === 0 ? '' : `${preview.counts.expired} expired`,
  ].filter((part) => part !== '');
  return kept.length === 0 ? '' : ` It keeps ${kept.join(', ')}: a post already publishing or published is not recalled.`;
}

export function previewText(preview: CancelPreview, confirmToken: string, note: string): string {
  const { schedule, counts } = preview;
  const owner = schedule.persona === null ? 'no persona' : `persona "${schedule.persona.name}"`;
  const nothing = counts.cancellable === 0;
  const summary = nothing
    ? `Cancelling schedule ${schedule.id} (${owner}) would remove no post: it has nothing left to cancel.`
    : `Cancelling schedule ${schedule.id} (${owner}) would remove ${counts.cancellable} unpublished post(s) of ${counts.total}.${keptSentence(preview)}`;
  const listed = preview.posts.length === 0
    ? ''
    : `\n${preview.posts.map((post) => postLine(post)).join('\n')}${preview.postsTotal > preview.posts.length ? `\n- and ${preview.postsTotal - preview.posts.length} more` : ''}`;
  const next = nothing
    ? 'Nothing was removed. Deleting the schedule alone is not an action of this server: cancel is only used to drop what is queued.'
    : `Nothing was removed. To cancel, call schedules_write with action "cancel", scheduleId "${schedule.id}" and confirmToken "${confirmToken}".`;
  return `${note}\n${summary}${listed}\n${jsonText(preview)}\n${next}`;
}

async function failure(error: unknown): Promise<McpToolResponse> {
  if (error instanceof ApiError && error.code !== null) {
    const body = JSON.stringify({ code: error.code, message: getErrorMessage(error), field: error.field });
    return { content: [{ type: 'text', text: `Error previewing the schedule cancel: ${body}` }], isError: true };
  }
  return handleLibraryCall(async () => {
    throw error;
  }, 'previewing the schedule cancel');
}

/**
 * Cancels a whole schedule in two steps: the call without confirmToken only previews
 * what it would remove and returns the token, so a cancel is never a surprise.
 */
export async function handleCancelSchedule(
  client: PostEngineerClient,
  args: { scheduleId: string; confirmToken?: string | undefined },
): Promise<McpToolResponse> {
  let preview: CancelPreview;
  try {
    preview = await client.getCancelSchedulePreview(args.scheduleId);
  } catch (error) {
    return failure(error);
  }
  const token = cancelToken(args.scheduleId, preview);
  if (args.confirmToken !== undefined && args.confirmToken !== token) {
    return {
      content: [{ type: 'text', text: previewText(preview, token, 'The confirmToken does not match the schedule as it is now (it changed since the preview, or the token is wrong).') }],
      isError: true,
    };
  }
  if (args.confirmToken === undefined) {
    return {
      content: [{ type: 'text', text: previewText(preview, token, 'Preview only — confirmation needed.') }],
    };
  }
  if (preview.counts.cancellable === 0) {
    return {
      content: [{ type: 'text', text: `Nothing was cancelled: schedule ${args.scheduleId} has no unpublished post left.` }],
    };
  }
  return handleLibraryCall(
    () => client.cancelSchedule(args.scheduleId),
    'cancelling schedule',
    (result) =>
      result.cancelledSlotIds.length === 0
        ? 'Schedule cancelled, but it had no unpublished post left: a post already publishing or published is not recalled'
        : `Schedule cancelled: ${result.cancelledSlotIds.length} unpublished post(s) removed`,
  );
}
