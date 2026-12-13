import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { SLOT_ID_SYNONYMS, actionDescription, movedTo, registerActionTool } from './action-tool.js';
import type { PostEngineerClient } from './client.js';
import { DESTRUCTIVE, READ_ONLY_LOCAL, titled } from './tool-annotations.js';
import { RETENTION_CURVE_DESCRIPTION } from './retention-curve-description.js';
import {
  CancelScheduleShape,
  DeleteSlotShape,
  GetSlotShape,
  ListPostsShape,
  ListSchedulesShape,
  RetrySlotDispatchShape,
  RetrySlotShape,
  ReplaceSlotMediaShape,
  ResyncNativeSlotShape,
  UpdateSlotTitleShape,
  handleCancelSchedule,
  handleDeleteSlot,
  handleGetSlot,
  handleListSchedules,
  handleRetrySlot,
  handleRetrySlotDispatch,
  handleReplaceSlotMedia,
  handleResyncNativeSlot,
  handleUpdateSlotTitle,
} from './tools.js';
import {
  GetLast24hMetricsShape,
  GetPostMetricsShape,
  GetPostShape,
  GetYouTubeRetentionCurveShape,
  handleGetPost,
  handleGetLast24hMetrics,
  handleGetPostMetrics,
  handleGetYouTubeRetentionCurve,
  handleListPosts,
} from './tools-posts.js';

const SCHEDULE_READ_SPECS = { list: ListSchedulesShape, get_slot: GetSlotShape };

const SCHEDULE_WRITE_SPECS = {
  cancel: CancelScheduleShape,
  update_slot_title: UpdateSlotTitleShape,
  delete_slot: DeleteSlotShape,
  retry_slot: RetrySlotShape,
  retry_dispatch: RetrySlotDispatchShape,
  replace_media: ReplaceSlotMediaShape,
  resync_native: ResyncNativeSlotShape,
};

const POSTS_SPECS = { list: ListPostsShape, get: GetPostShape };

const INSIGHTS_SPECS = {
  post_metrics: GetPostMetricsShape,
  last_day: GetLast24hMetricsShape,
  retention_curve: GetYouTubeRetentionCurveShape,
};

export function registerLibraryTools(server: McpServer, client: PostEngineerClient): void {
  registerActionTool(
    server,
    'schedules',
    actionDescription(
      `Your schedules and their slots: upcoming, held or failed, read-only. list: the schedules (when they publish and to which accounts), each with scheduleId and its persona; the slots themselves are posts. get_slot: one slot with its status and user notices. To change a slot, use schedules_write; to read a post, use posts.`,
      SCHEDULE_READ_SPECS,
    ),
    SCHEDULE_READ_SPECS,
    titled(READ_ONLY_LOCAL, 'Read schedules'),
    {
      list: async (args) => handleListSchedules(client, args),
      get_slot: async (args) => handleGetSlot(client, args),
    },
    { movedActions: movedTo('schedules_write', SCHEDULE_WRITE_SPECS), synonyms: SLOT_ID_SYNONYMS },
  );

  registerActionTool(
    server,
    'schedules_write',
    actionDescription(
      `Change a scheduled slot: upcoming, held or failed. update_slot_title / delete_slot: one slot of a schedule. retry_slot: publishes a failed or partly failed post again to the accounts that failed (its media is kept 7 days). retry_dispatch: sets the wake-up of a post the detail page shows as not scheduled, so it publishes at its time. replace_media: gives a failed or expired post a new upload and queues it again when its media is gone. resync_native: removes the post scheduled on YouTube, Facebook or Fanvue and uploads it again with the current title, text and time — use it when the network refused the edit and the account shows out of sync. cancel: cancels a whole schedule and every unpublished slot in it, so to drop one slot use delete_slot; a post already publishing or published is not recalled. To read a slot, use schedules (action: get_slot); to read a post, use posts.`,
      SCHEDULE_WRITE_SPECS,
      { update_slot_title: 'slotId, and a title or a firstComment' },
    ),
    SCHEDULE_WRITE_SPECS,
    titled(DESTRUCTIVE, 'Change schedules'),
    {
      cancel: async (args) => handleCancelSchedule(client, args),
      update_slot_title: async (args) => handleUpdateSlotTitle(client, args),
      delete_slot: async (args) => handleDeleteSlot(client, args),
      retry_slot: async (args) => handleRetrySlot(client, args),
      retry_dispatch: async (args) => handleRetrySlotDispatch(client, args),
      replace_media: async (args) => handleReplaceSlotMedia(client, args),
      resync_native: async (args) => handleResyncNativeSlot(client, args),
    },
    { movedActions: movedTo('schedules', SCHEDULE_READ_SPECS), synonyms: SLOT_ID_SYNONYMS },
  );

  registerActionTool(
    server,
    'posts',
    actionDescription(
      `Your published and scheduled posts, read-only. list: the recent posts with their status and links, each with slotId and slotAt. get: one post by slotId, with its publish results, its metrics per network (views, likes, comments) and its live view count. To list or read a slot, use schedules; to change one, use schedules_write.`,
      POSTS_SPECS,
    ),
    POSTS_SPECS,
    titled(READ_ONLY_LOCAL, 'Read posts'),
    {
      list: async (args) => handleListPosts(client, args),
      get: async (args) => handleGetPost(client, args),
    },
    { synonyms: SLOT_ID_SYNONYMS },
  );

  registerActionTool(
    server,
    'insights',
    actionDescription(
      'How your posts performed, read-only. post_metrics: per-network snapshots of published posts at 3, 7 and 28 days (views, likes, comments, average view duration, published date, ageHours: the real age at the reading), filterable by post, persona, network, account and window, plus live: the current count of up to 50 recent posts with fetchedAt and viewsPerDay. Pass a post id to read one post; the metrics of one post also come from posts (action: get). last_day: YouTube only, the views and engagement of the latest full day YouTube Analytics reports for each video, with totals, filterable by persona, account and provider (any other network answers empty); a video published that day counts everything since publishing, and a video with no reported day yet lands in skipped.noBaseline. ' +
        RETENTION_CURVE_DESCRIPTION,
      INSIGHTS_SPECS,
      { retention_curve: 'slotId, or account and video' },
    ),
    INSIGHTS_SPECS,
    titled(READ_ONLY_LOCAL, 'Read post insights'),
    {
      post_metrics: async (args) => handleGetPostMetrics(client, args),
      last_day: async (args) => handleGetLast24hMetrics(client, args),
      retention_curve: async (args) => handleGetYouTubeRetentionCurve(client, args),
    },
    { synonyms: SLOT_ID_SYNONYMS },
  );
}
