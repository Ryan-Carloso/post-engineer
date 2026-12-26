import { z } from 'zod';
import { FIRST_COMMENT_MAX_LENGTH } from './contracts/first-comment.js';
import { NATIVE_PROVIDERS } from './contracts/providers.js';
import { MACHINE_RANGE_MAX_SLOTS, MACHINE_RANGE_MAX_SPAN_DAYS, SCHEDULE_LIST_MAX_LIMIT } from './contracts/schedule.js';

export const ListSchedulesShape = {
  persona: z
    .string()
    .min(1)
    .optional()
    .describe('One persona, by name or id.'),
  limit: z.number().int().min(1).max(SCHEDULE_LIST_MAX_LIMIT).default(20).describe(`Default 20, max ${SCHEDULE_LIST_MAX_LIMIT}.`),
  before: z.string().optional().describe('Previous nextBefore, until null.'),
};

const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;
const isoInstant = (what: string) =>
  z.string().regex(ISO_INSTANT, `${what} must be an ISO-8601 timestamp with a UTC offset, e.g. 2026-11-01T00:00:00-03:00.`);

export const ListSchedulesSchema = z.object(ListSchedulesShape);

export const ListPostsShape = {
  persona: z
    .string()
    .min(1)
    .optional()
    .describe('Only the posts of this persona, by name or id. Every row also names its own persona, so the answer explains itself without this filter.'),
  limit: z.number().int().min(1).max(500).default(20).describe('Max number of upcoming and past posts to return (each list). Default 20, max 500. Ignored when from/to are given.'),
  from: isoInstant('from').optional().describe(`Range mode (with to): [from, to) publishAt window, any status, one request. Max ${MACHINE_RANGE_MAX_SPAN_DAYS} days, cap ${MACHINE_RANGE_MAX_SLOTS} posts, truncated=true past the cap.`),
  to: isoInstant('to').optional().describe('Range mode (with from): end of the window, exclusive.'),
};

export const ListPostsSchema = z
  .object(ListPostsShape)
  .refine((value) => (value.from === undefined) === (value.to === undefined), {
    message: 'from and to must be provided together.',
  })
  .refine(
    (value) =>
      value.from === undefined || value.to === undefined || Date.parse(value.from) < Date.parse(value.to),
    { message: 'from must be before to.' },
  )
  .refine(
    (value) =>
      value.from === undefined ||
      value.to === undefined ||
      Date.parse(value.to) - Date.parse(value.from) <= MACHINE_RANGE_MAX_SPAN_DAYS * 86_400_000,
    {
      message: `The range cannot exceed ${MACHINE_RANGE_MAX_SPAN_DAYS} days: narrow from/to to at most ${MACHINE_RANGE_MAX_SPAN_DAYS} days (one request returns at most ${MACHINE_RANGE_MAX_SLOTS} posts).`,
    },
  );

export const CancelScheduleShape = {
  scheduleId: z
    .string()
    .min(1, 'scheduleId is empty: pass the id from schedules (action: list)')
    .describe(
      'The scheduleId to cancel, from schedules (action: list) or publish_video (action: publish_existing, mode scheduled). Unpublished posts (ready) are removed. A post already publishing or published is not recalled.',
    ),
  confirmToken: z
    .string()
    .min(1)
    .optional()
    .describe('Omit it first: the call only previews what would be removed and returns the token. Send that token to cancel.'),
};

export const CancelScheduleSchema = z.object(CancelScheduleShape);

export const GetSlotShape = {
  postId: z
    .string()
    .min(1, 'postId is empty: pass the id from posts (action: list)')
    .describe('The post id (postId from posts (action: list) or publish_video (action: publish_existing)); slotId and id are accepted as aliases.'),
};

export const GetSlotSchema = z.object(GetSlotShape);

export const UpdateSlotTitleShape = {
  postId: z
    .string()
    .min(1, 'postId is empty: pass the id from posts (action: list)')
    .describe('The post id (postId from posts (action: list) or publish_video (action: publish_existing)); slotId and id are accepted as aliases.'),
  title: z
    .string()
    .min(1, 'title must not be empty')
    .optional()
    .describe('The new title text of the post. Only a post that is still ready (not yet publishing) can be edited; a published or mid-flight post is rejected.'),
  firstComment: z
    .string()
    .trim()
    .min(1, 'firstComment cannot be cleared through this tool: pass a non-empty replacement.')
    .max(FIRST_COMMENT_MAX_LENGTH, `firstComment must be at most ${FIRST_COMMENT_MAX_LENGTH} characters`)
    .optional()
    .describe('The new first comment of a ready post, posted right after it publishes. It cannot be cleared: pass a non-empty replacement. Pass title, firstComment or both.'),
};

export const UpdateSlotTitleSchema = z.object(UpdateSlotTitleShape).refine(
  (value) => value.title !== undefined || value.firstComment !== undefined,
  { message: 'Provide title, firstComment or both.' },
);

export const DeleteSlotShape = {
  postId: z
    .string()
    .min(1, 'postId is empty: pass the id from posts (action: list)')
    .describe(
      'The post id to delete. Only a ready or failed post can be deleted; the schedule\'s last post cannot be: cancel the whole schedule with schedules_write (action: cancel).',
    ),
};

export const DeleteSlotSchema = z.object(DeleteSlotShape);

export const ResyncNativeSlotShape = {
  postId: z
    .string()
    .min(1, 'postId is empty: pass the id from posts (action: list)')
    .describe(
      'The post id whose post is scheduled on a network (YouTube, Facebook or Fanvue). The scheduled item is removed there and uploaded again with the current title, text and time.',
    ),
  provider: z
    .enum(NATIVE_PROVIDERS)
    .describe('The network that holds the scheduled item: youtube, facebook or fanvue.'),
  accountId: z
    .string()
    .min(1, 'accountId is required')
    .describe('The account that has the item scheduled. posts (action: get) lists it under nativeAccounts.'),
};

export const ResyncNativeSlotSchema = z.object(ResyncNativeSlotShape);

export const RetrySlotShape = {
  postId: z
    .string()
    .min(1, 'postId is empty: pass the id from posts (action: list)')
    .describe(
      'The post id to retry. Only a failed post, or a published one where some accounts failed, can be retried, and only while its media is kept (7 days after the failure). Accounts that already published are never posted again. Expired media fails with MEDIA_EXPIRED: schedule the post again.',
    ),
};

export const RetrySlotSchema = z.object(RetrySlotShape);

export const RetrySlotDispatchShape = {
  postId: z
    .string()
    .min(1, 'postId is empty: pass the id from posts (action: list)')
    .describe(
      'The ready or publishing post whose wake-up is missing: posts (action: get) reports "not scheduled" when a post lost its alarm. A post whose status has no wake-up is refused.',
    ),
};

export const RetrySlotDispatchSchema = z.object(RetrySlotDispatchShape);

export const ReplaceSlotMediaShape = {
  postId: z
    .string()
    .min(1, 'postId is empty: pass the id from posts (action: list)')
    .describe(
      'The failed or expired post whose media is gone: the new media queues it again as ready.',
    ),
  uploadId: z
    .string()
    .min(1, 'uploadId is required')
    .describe(
      'The finished upload ID of the new video, returned by publish_video (create_upload then complete_upload). A 409 means the upload was already used by another post.',
    ),
};

export const ReplaceSlotMediaSchema = z.object(ReplaceSlotMediaShape);
