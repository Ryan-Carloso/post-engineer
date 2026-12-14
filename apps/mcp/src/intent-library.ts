import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { actionDescription, actionShape, byAction } from './action-tool.js';
import type { PostEngineerClient } from './client.js';
import { DESTRUCTIVE, READ_ONLY, titled } from './tool-annotations.js';
import { POINTER_POSTS_SCHEDULES } from './server-instructions.js';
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

const SCHEDULES_SPECS = {
  list: ListSchedulesShape,
  cancel: CancelScheduleShape,
  get_slot: GetSlotShape,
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
  server.tool(
    'schedules',
    actionDescription(
      `Your scheduled posts (future slots). list: the schedules. get_slot / update_slot_title / delete_slot: one slot of a schedule. retry_slot: publishes a failed or partly failed post again to the accounts that failed (its media is kept 7 days). retry_dispatch: sets the wake-up of a post the detail page shows as not scheduled, so it publishes at its time. replace_media: gives a failed or expired post a new upload and queues it again when its media is gone. resync_native: removes the post scheduled on YouTube, Facebook or Fanvue and uploads it again with the current title, text and time — use it when the network refused the edit and the account shows out of sync. cancel: cancels a whole schedule: unpublished slots are removed; a post already publishing or published is not recalled. ${POINTER_POSTS_SCHEDULES}`,
      SCHEDULES_SPECS,
    ),
    actionShape(SCHEDULES_SPECS),
    titled(DESTRUCTIVE, 'List and manage schedules'),
    byAction(
      {
        list: async () => handleListSchedules(client),
        cancel: async (args) => handleCancelSchedule(client, args),
        get_slot: async (args) => handleGetSlot(client, args),
        update_slot_title: async (args) => handleUpdateSlotTitle(client, args),
        delete_slot: async (args) => handleDeleteSlot(client, args),
        retry_slot: async (args) => handleRetrySlot(client, args),
        retry_dispatch: async (args) => handleRetrySlotDispatch(client, args),
        replace_media: async (args) => handleReplaceSlotMedia(client, args),
        resync_native: async (args) => handleResyncNativeSlot(client, args),
      },
      SCHEDULES_SPECS,
      'schedules',
    ),
  );

  server.tool(
    'posts',
    actionDescription(`Your published and scheduled posts. list: the recent posts with their status and links. get: one post by slot id, with its publish results and its media or thumbnail as an image. ${POINTER_POSTS_SCHEDULES}`, POSTS_SPECS),
    actionShape(POSTS_SPECS),
    titled(READ_ONLY, 'List and manage posts'),
    byAction(
      {
        list: async (args) => handleListPosts(client, args),
        get: async (args) => handleGetPost(client, args),
      },
      POSTS_SPECS,
      'posts',
    ),
  );

  server.tool(
    'insights',
    actionDescription('How your posts performed. post_metrics: per-network snapshots of published posts at 3, 7 and 28 days (views, likes, comments, average view duration, published date, ageHours: the real age at the reading), filterable by persona, network, account and window, plus live: the current count of up to 50 recent posts with fetchedAt and viewsPerDay. last_day: YouTube only, the views and engagement of the latest full day YouTube Analytics reports for each video, with totals, filterable by persona, account and provider (any other network answers empty); a video published that day counts everything since publishing, and a video with no reported day yet lands in skipped.noBaseline. ' + RETENTION_CURVE_DESCRIPTION, INSIGHTS_SPECS),
    actionShape(INSIGHTS_SPECS),
    titled(READ_ONLY, 'Read post insights'),
    byAction(
      {
        post_metrics: async (args) => handleGetPostMetrics(client, args),
        last_day: async (args) => handleGetLast24hMetrics(client, args),
        retention_curve: async (args) => handleGetYouTubeRetentionCurve(client, args),
      },
      INSIGHTS_SPECS,
      'insights',
    ),
  );
}
