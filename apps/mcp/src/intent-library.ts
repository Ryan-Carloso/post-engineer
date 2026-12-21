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
  GetPublishFailuresShape,
  GetYouTubeRetentionCurveShape,
  handleGetPost,
  handleGetLast24hMetrics,
  handleGetPostMetrics,
  handleGetPublishFailures,
  handleGetYouTubeRetentionCurve,
  handleListPosts,
} from './tools-posts.js';
import { SetThumbnailTagsShape, handleSetThumbnailTags } from './thumbnail-tags-action.js';

const SCHEDULE_READ_SPECS = { list: ListSchedulesShape, get_slot: GetSlotShape };

const SCHEDULE_WRITE_SPECS = {
  cancel: CancelScheduleShape,
  update_slot_title: UpdateSlotTitleShape,
  delete_slot: DeleteSlotShape,
  retry_slot: RetrySlotShape,
  retry_dispatch: RetrySlotDispatchShape,
  replace_media: ReplaceSlotMediaShape,
  resync_native: ResyncNativeSlotShape,
  set_thumbnail_tags: SetThumbnailTagsShape,
};

const POSTS_SPECS = { list: ListPostsShape, get: GetPostShape };

const INSIGHTS_SPECS = {
  post_metrics: GetPostMetricsShape,
  last_day: GetLast24hMetricsShape,
  retention_curve: GetYouTubeRetentionCurveShape,
  publish_failures: GetPublishFailuresShape,
};

export function registerLibraryTools(server: McpServer, client: PostEngineerClient): void {
  registerActionTool(
    server,
    'schedules',
    actionDescription(
      `Your schedules, read-only. list: the recurring rules (days, hour window, posts per day, accounts, persona) with scheduleId and schedulesTotal; the posts it queued are posts (action: list). get_slot: one post, by postId, with its status and user notices. Change a post with schedules_write.`,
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
      `Change a post: upcoming or failed. update_slot_title / delete_slot: one post of a schedule, by postId. retry_slot: republishes a failed post to failed accounts (media kept 7 days), or retries now a parked far-retry post (nextRetryAt), cancelling it. retry_dispatch: sets the wake-up of a post the site shows as not scheduled. replace_media: gives a failed or expired post a new upload and queues it again. resync_native: removes the YouTube/Facebook/Fanvue scheduled post and re-uploads it with current title, text and time, when the network refused the edit. cancel: cancels a whole schedule and its unpublished posts (one post: delete_slot); previews first, returns the confirm token, never recalls publishing/published posts. set_thumbnail_tags: tags a YouTube post thumbnail. Read a post with posts (action: get) or schedules (action: get_slot).`,
      SCHEDULE_WRITE_SPECS,
      { update_slot_title: 'postId, and a title or a firstComment' },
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
      set_thumbnail_tags: async (args) => handleSetThumbnailTags(client, args),
    },
    { movedActions: movedTo('schedules', SCHEDULE_READ_SPECS), synonyms: SLOT_ID_SYNONYMS },
  );

  registerActionTool(
    server,
    'posts',
    actionDescription(
      `Your published and scheduled posts, read-only. list: the posts with their status and links, each with postId, publishAt, scheduleId and media (media.uploadId is the upload publish_video (action: publish_existing) takes). get: one post by postId, with publish results, native items, metrics, live views and its media or thumbnail as an image. Change a post with schedules_write.`,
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
      'Post performance, read-only. post_metrics: per-network snapshots of published posts at 3, 7 and 28 days (views, likes, comments, average view duration, published date, ageHours: the real age at the reading), filterable by post, persona, network, account and window, plus live: the current count of up to 50 recent posts with fetchedAt and viewsPerDay. Pass a post id to read one post; the metrics of one post also come from posts (action: get). last_day: YouTube only, the views and engagement of the latest full day YouTube Analytics reports for each video, with totals, filterable by persona, account and provider (any other network answers empty); a video published that day counts everything since publishing, and a video with no reported day yet lands in skipped.noBaseline. publish_failures: the publish failures of the 7d or 28d period (28d by default) grouped by network and failure category (auth, rate_limit, provider, validation, other), each bar with its count and cumulativePct and a total, filterable by persona, account and provider. ' +
      'How your posts performed, read-only. post_metrics: per-network snapshots of published posts at 3, 7 and 28 days (views, likes, comments, average view duration, published date, ageHours: the real age at the reading), filterable by post, persona, network, account and window, plus live: the current count of up to 50 recent posts with fetchedAt and viewsPerDay. Pass a post id to read one post; its metrics also come from posts (action: get). last_day: YouTube only, the views and engagement of the latest full day YouTube Analytics reports for each video, with totals, filterable by persona, account and provider (any other network answers empty); a video published that day counts everything since publishing, and a video with no reported day yet lands in skipped.noBaseline. publish_failures: the publish failures of the 7d or 28d period (28d by default) grouped by network and failure category (auth, rate_limit, provider, validation, other), each bar with its count and cumulativePct and a total, filterable by persona, account and provider. ' +
        RETENTION_CURVE_DESCRIPTION,
      INSIGHTS_SPECS,
      { retention_curve: 'postId, or account and video' },
    ),
    INSIGHTS_SPECS,
    titled(READ_ONLY_LOCAL, 'Read post insights'),
    {
      post_metrics: async (args) => handleGetPostMetrics(client, args),
      last_day: async (args) => handleGetLast24hMetrics(client, args),
      retention_curve: async (args) => handleGetYouTubeRetentionCurve(client, args),
      publish_failures: async (args) => handleGetPublishFailures(client, args),
    },
    { synonyms: SLOT_ID_SYNONYMS },
  );
}
