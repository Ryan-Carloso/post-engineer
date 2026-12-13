import { z } from 'zod';
import { FIRST_COMMENT_MAX_LENGTH } from './contracts/first-comment.js';
import { NATIVE_PROVIDERS } from './contracts/providers.js';

export const ListSchedulesShape = {
  persona: z
    .string()
    .min(1)
    .optional()
    .describe('Only the schedules of this persona, by name or id. Every row also names its persona, so the answer explains itself without this filter.'),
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
    .describe('Only the posts of this persona, by name or id (personas (action: list) shows both). Every row also names its own persona, so the answer explains itself without this filter.'),
  limit: z.number().int().min(1).max(500).default(20).describe('Max number of upcoming and past posts to return (each list). Default 20, max 500. Ignored when from/to are given.'),
  from: isoInstant('from').optional().describe('Range mode (with to): start of the window, inclusive. Returns every post of any status with slot_at in [from, to) as a single slots list, plus truncated=true when the cap was hit. At most 62 days.'),
  to: isoInstant('to').optional().describe('Range mode (with from): end of the window, exclusive.'),
};

export const ListPostsSchema = z.object(ListPostsShape).refine((value) => (value.from === undefined) === (value.to === undefined), {
  message: 'from and to must be provided together.',
});

export const CancelScheduleShape = {
  scheduleId: z
    .string()
    .min(1, 'scheduleId is empty: pass the id from schedules (action: list)')
    .describe(
      'The scheduleId to cancel, from schedules (action: list) or from the answer of publish_video (action: publish_existing, mode scheduled). Unpublished slots (ready) are removed. A post already publishing or published is not recalled.',
    ),
};

export const CancelScheduleSchema = z.object(CancelScheduleShape);

export const GetSlotShape = {
  slotId: z
    .string()
    .min(1, 'slotId is empty: pass the id from posts (action: list)')
    .describe('The slot ID (the slotId field from posts (action: list) or publish_video (action: publish_existing)).'),
};

export const GetSlotSchema = z.object(GetSlotShape);

export const UpdateSlotTitleShape = {
  slotId: z
    .string()
    .min(1, 'slotId is empty: pass the id from posts (action: list)')
    .describe('The slot ID (the slotId field from posts (action: list) or publish_video (action: publish_existing)).'),
  title: z
    .string()
    .min(1, 'title must not be empty')
    .optional()
    .describe('The new title text for the slot. Only a slot that is still ready (not yet publishing) can be edited; published or mid-flight slots are rejected.'),
  firstComment: z
    .string()
    .trim()
    .min(1, 'firstComment cannot be cleared through this tool: pass a non-empty replacement.')
    .max(FIRST_COMMENT_MAX_LENGTH, `firstComment must be at most ${FIRST_COMMENT_MAX_LENGTH} characters`)
    .optional()
    .describe('The new first comment of a ready slot, posted on the post right after it publishes. It cannot be cleared: pass a non-empty replacement. Pass title, firstComment or both.'),
};

export const UpdateSlotTitleSchema = z.object(UpdateSlotTitleShape).refine(
  (value) => value.title !== undefined || value.firstComment !== undefined,
  { message: 'Provide title, firstComment or both.' },
);

export const DeleteSlotShape = {
  slotId: z
    .string()
    .min(1, 'slotId is empty: pass the id from posts (action: list)')
    .describe(
      'The slot ID to delete. Only ready or failed slots can be deleted; published or mid-flight slots are rejected. The schedule\'s last slot cannot be deleted — delete the whole schedule with schedules_write (action: cancel) instead.',
    ),
};

export const DeleteSlotSchema = z.object(DeleteSlotShape);

export const ResyncNativeSlotShape = {
  slotId: z
    .string()
    .min(1, 'slotId is empty: pass the id from posts (action: list)')
    .describe(
      'The slot ID whose post is scheduled on a network (YouTube, Facebook or Fanvue). The scheduled item is removed there and uploaded again with the current title, text and time.',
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
  slotId: z
    .string()
    .min(1, 'slotId is empty: pass the id from posts (action: list)')
    .describe(
      'The slot ID to retry. Only a failed post, or a published one where some accounts failed, can be retried, and only while its media is kept (7 days after the failure). Accounts that already published are never posted again. Expired media fails with MEDIA_EXPIRED: schedule the post again.',
    ),
};

export const RetrySlotSchema = z.object(RetrySlotShape);

export const RetrySlotDispatchShape = {
  slotId: z
    .string()
    .min(1, 'slotId is empty: pass the id from posts (action: list)')
    .describe(
      'The ready or publishing slot whose wake-up is missing: posts (action: get) reports "not scheduled" when such a post lost its alarm. Setting it again succeeds when the wake-up service answers; a slot whose status has no wake-up is refused.',
    ),
};

export const RetrySlotDispatchSchema = z.object(RetrySlotDispatchShape);

export const ReplaceSlotMediaShape = {
  slotId: z
    .string()
    .min(1, 'slotId is empty: pass the id from posts (action: list)')
    .describe(
      'The failed or expired slot whose media is gone or rejected. Only a failed or expired post can have its media replaced; the new media queues the slot again as ready.',
    ),
  uploadId: z
    .string()
    .min(1, 'uploadId is required')
    .describe(
      'The finished upload ID of the new video, returned by publish_video (create_upload then complete_upload). A 409 means the upload was already used by another slot.',
    ),
};

export const ReplaceSlotMediaSchema = z.object(ReplaceSlotMediaShape);
