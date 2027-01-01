import { personaCardFormFields, personaCardOperationSchemas } from './openapi-persona-card-schemas.mjs'; import { personaBibleOperationSchemas } from './openapi-persona-bible-schemas.mjs'; import { personaMemoryOperationSchemas } from './openapi-persona-memory-schemas.mjs'; import { thumbnailTagsOperationSchemas } from './openapi-thumbnail-tags-schemas.mjs'; import { experimentTestOperationSchemas } from './openapi-experiment-tests-schemas.mjs'; import { metricsOperationSchemas } from './openapi-metrics-schemas.mjs'; import { videoOperationSchemas } from './openapi-videos-schemas.mjs'; import { promptOperationSchemas } from './openapi-prompts-schemas.mjs'; import { videoScriptOperationSchemas } from './openapi-video-scripts-schemas.mjs'; import { liveOperationSchemas } from './openapi-live-schemas.mjs'; import { whopOperationSchemas } from './openapi-whop-schemas.mjs'; import { NATIVE_PROVIDERS, OAUTH_CONNECT_PROVIDERS, SCHEDULE_ACCOUNT_COLUMNS, SOCIAL_PROVIDERS as providers } from '../../../shared/contracts/providers.ts'; import { MAX_PERSONA_PHOTO_BYTES, PERSONA_PHOTO_CONTENT_TYPES } from '../../../shared/contracts/upload-types.ts';

const object = (properties, required = []) => ({
  type: 'object',
  properties,
  ...(required.length > 0 ? { required } : {}),
});
const str = { type: 'string' };
const strArray = { type: 'array', items: str };
const int = { type: 'integer' };
const fields = (schema, names) => Object.fromEntries(names.map((name) => [name, schema]));

export const componentSchemas = {
  Error: object(
    {
      success: { type: 'boolean', enum: [false] },
      error: str,
      code: { type: 'string', description: 'Stable error code.' },
      field: { type: 'string', description: 'Offending request field, when known.' },
    },
    ['success', 'error'],
  ),
};

const success = (properties) => object({ success: { type: 'boolean', enum: [true] }, ...properties }, ['success']);

const personaFields = { ...personaCardFormFields,
  name: { type: 'string', description: 'Required on create.' },
  photoUploadId: { type: 'string', format: 'uuid', description: 'Optional. The uploadId of a completed persona photo upload (POST /api/persona/photo-upload-url, PUT, then complete). A photo file in the form is refused.' },
  publishingAccounts: { type: 'string', description: 'Create only: JSON object of account ids per provider.' },
};
const multipart = 'multipart/form-data';
const personaIdQuery = [{ name: 'personaId', required: true }];

const personaSummary = object({
  ...fields(str, ['id', 'name']),
  createdAt: { type: 'string', format: 'date-time' },
  ...fields(str, ['avatarUrl', 'photoUrl']),
});

const scheduleSummary = object({
  id: str,
  persona_id: { type: 'string', nullable: true },
  providers: strArray,
  ...fields(strArray, Object.values(SCHEDULE_ACCOUNT_COLUMNS)),
  days_of_week: { type: 'array', items: int },
  ...fields(int, ['start_hour', 'end_hour', 'posts_per_day']),
  timezone: str,
  active: { type: 'boolean' },
  created_at: { type: 'string', format: 'date-time' },
  publish_mode: str,
});

const anyObject = { type: 'object', additionalProperties: true };
const ok = success({});

const toolConfigPresence = {
  configured: { type: 'boolean' },
  searchTool: { type: 'string', enum: ['tavily', 'exa', 'own'], nullable: true },
  stockSources: { type: 'array', items: { type: 'string', enum: ['pexels', 'pixabay', 'coverr'] } },
  keysPresent: object(
    fields({ type: 'boolean' }, ['tavily', 'exa', 'pexels', 'pixabay', 'coverr']),
    ['tavily', 'exa', 'pexels', 'pixabay', 'coverr'],
  ),
  keysLast4: object(
    fields({ type: 'string', nullable: true }, ['tavily', 'exa', 'pexels', 'pixabay', 'coverr']),
    ['tavily', 'exa', 'pexels', 'pixabay', 'coverr'],
  ),
};

export const operationSchemas = {
  'POST /api/persona': {
    contentType: multipart,
    request: object(personaFields, ['name']),
    response: success({ personaId: str }),
  },
  'POST /api/persona/photo-upload-url': {
    description:
      'Mint a signed upload for a persona photo: PUT the image to signedUrl with Content-Type equal to contentType within five minutes, complete it with POST /api/videos/uploads/{uploadId}/complete, then send photoUploadId to POST or PATCH /api/persona.',
    request: object(
      {
        contentType: { type: 'string', enum: [...PERSONA_PHOTO_CONTENT_TYPES] },
        sizeBytes: { type: 'integer', minimum: 1, maximum: MAX_PERSONA_PHOTO_BYTES },
      },
      ['contentType', 'sizeBytes'],
    ),
    response: success({ uploadId: str, signedUrl: str, expiresAt: str, maxBytes: { type: 'integer' } }),
    extraResponses: {
      413: 'VIDEO_UPLOAD_TOO_LARGE: declared size over the 10 MB photo limit.',
      502: 'The signed upload URL could not be created.',
      503: 'STORAGE_NOT_CONFIGURED: media storage is not configured on this server.',
    },
  },
  'PATCH /api/persona': {
    query: personaIdQuery,
    contentType: multipart,
    request: object(personaFields),
    response: ok,
  },
  'DELETE /api/persona': { query: personaIdQuery, response: ok },
  'GET /api/persona/list': {
    response: object({
      authenticated: { type: 'boolean' },
      personas: { type: 'array', items: personaSummary },
    }),
  },
  'GET /api/schedule': {
    description: 'Without query parameters it answers the schedules oldest first, cut at the 1000 rows one database request returns. With limit it answers one page, newest first, with total and nextBefore.',
    query: [
      { name: 'limit', required: false, description: '1 to 100. Required when before or personaId is sent.' },
      { name: 'before', required: false, description: 'nextBefore of the previous page.' },
      { name: 'personaId', required: false, description: 'Only the schedules of this persona.' },
    ],
    response: success({
      schedules: { type: 'array', items: scheduleSummary },
      total: { type: 'integer', minimum: 0, description: 'Paged answers only: how many schedules match, on every page together.' },
      nextBefore: { type: 'string', nullable: true, description: 'Paged answers only: pass as before for the next page; null on the last page.' },
    }),
  },
  'DELETE /api/schedule': {
    query: [{ name: 'id', required: true }],
    response: success({ cancelledSlotIds: strArray }),
  },
  'GET /api/schedule/cancel-preview': {
    query: [{ name: 'id', required: true, description: 'The schedule to preview.' }],
    description: 'What DELETE /api/schedule (cancel) would remove, before it happens: the counts, the unpublished posts, and the persona. The same call with a confirmToken on the MCP tool cancels.',
    response: success({
      schedule: object({
        id: str,
        persona: { type: 'object', nullable: true, properties: fields(str, ['id', 'name']) },
        providers: strArray,
        publishMode: { type: 'string', enum: ['scheduled', 'asap'] },
      }),
      counts: object(fields(int, ['cancellable', 'publishing', 'published', 'failed', 'expired', 'total'])),
      posts: { type: 'array', items: object({ id: str, publishAt: str, status: str, title: { type: 'string', nullable: true } }) },
      postsTotal: int,
    }),
  },
  'GET /api/schedule/slots/[slotId]': {
    description: `slotId is the slot id returned by publish-existing. The slot post detail fields are returned at the top level next to success.`,
    response: success({}),
  },
  'PATCH /api/schedule/slots/[slotId]': {
    description: 'Send title, firstComment or both. firstComment is posted as a comment on the post right after it publishes (YouTube, Instagram, Bluesky, LinkedIn, Threads and Telegram; other networks skip it); null or an empty string removes it.',
    request: object({ title: { type: 'string', minLength: 1 }, firstComment: { type: 'string', nullable: true, maxLength: 1000 } }),
    response: success({ title: str, firstComment: { type: 'string', nullable: true } }),
  },
  'DELETE /api/schedule/slots/[slotId]': { response: ok },
  'POST /api/schedule/slots/[slotId]/retry': {
    description: 'Publishes a failed post, or a published one where some accounts failed, again to the accounts that failed. Accounts that already published are never posted twice. The media is kept 7 days after the failure.',
    response: success({ status: { type: 'string', enum: ['ready'] } }),
    extraResponses: {
      409: 'SLOT_NOT_RETRYABLE: only a failed or partly failed post can be retried.',
      410: 'MEDIA_EXPIRED: the media of this post expired. Schedule the post again.',
    },
  },
  'POST /api/schedule/slots/[slotId]/dispatch': {
    description:
      'Sets the wake-up of a ready or publishing post again, for the post the app reports as not scheduled (dispatch.scheduled false in GET /api/schedule/slots/{slotId}) because the wake-up service answered with an error. The alarm is what publishes the post at its time on a Vercel deployment; nothing is published by the call itself.',
    response: success({ scheduled: { type: 'boolean', enum: [true] } }),
    extraResponses: {
      409: 'No wake-up to set: the slot is not ready or publishing, it has no wake-up time, or the deployment publishes from its own scheduler.',
      502: 'The wake-up Worker could not be reached, so the post is still not scheduled.',
    },
  },
  'POST /api/schedule/slots/[slotId]/replace-media': {
    description: 'Gives a failed or expired post a new upload and queues it again as ready. Upload the file first with publish_video (create_upload then complete_upload) and pass the finished uploadId. Title, description, first comment and the custom thumbnail stay.',
    request: object({ uploadId: { type: 'string', format: 'uuid' } }),
    response: success({ status: { type: 'string', enum: ['ready'] } }),
    extraResponses: {
      409: 'SLOT_NOT_REPLACEABLE or VIDEO_UPLOAD_CONSUMED: only a failed or expired post can be re-media\'d, and a finished upload can be used by one slot only.',
    },
  },
  'POST /api/schedule/slots/[slotId]/native/resync': {
    description: 'Removes the post scheduled on YouTube, Facebook or Fanvue and uploads it again with the current title, text and time, so an account the network refused to edit publishes with the data on the site. Only an account that has an item on that network can be resynced.',
    request: object({
      provider: { type: 'string', enum: [...NATIVE_PROVIDERS] },
      accountId: { type: 'string' },
    }),
    response: success(),
    extraResponses: {
      409: 'NATIVE_NOT_SCHEDULED, NATIVE_OPEN_ON_NETWORK or NATIVE_FROZEN: the account has no item on that network, the network will not remove it, or the post is within two minutes of publishing.',
      502: 'NATIVE_REMOVAL_FAILED: the network could not remove the item, so nothing happened.',
    },
  },
  'GET /api/account': {
    response: object({
      authenticated: { type: 'boolean' },
      accounts: { type: 'array', items: anyObject },
      message: str,
    }),
  },
  'GET /api/tool-config': {
    response: success(toolConfigPresence),
  },
  'PUT /api/tool-config': {
    request: object(
      {
        searchTool: { type: 'string', enum: ['tavily', 'exa', 'own'], nullable: true },
        stockSources: { type: 'array', items: { type: 'string', enum: ['pexels', 'pixabay', 'coverr'] } },
        keys: object(fields({ ...str, minLength: 1, maxLength: 512 }, ['tavily', 'exa', 'pexels', 'pixabay', 'coverr'])),
      },
      ['searchTool', 'stockSources', 'keys'],
    ),
    response: success({ ...toolConfigPresence, configured: { type: 'boolean', enum: [true] } }),
  },
  'GET /api/pinterest/boards': {
    query: [{ name: 'accountId', required: true, description: 'Pinterest user id stored at OAuth connect.' }],
    response: success({
      boards: {
        type: 'array',
        items: object(
          {
            id: str,
            name: { type: 'string', nullable: true },
            description: { type: 'string', nullable: true },
          },
          ['id'],
        ),
      },
    }),
  },
  'DELETE /api/account': {
    query: [
      { name: 'provider', required: true, enum: providers },
      { name: 'providerAccountId', required: true },
    ],
    response: object(
      {
        success: { type: 'boolean', enum: [true] },
        stillScheduled: {
          type: 'array',
          items: { type: 'string', format: 'uuid' },
          description: 'Posts that the network refused to cancel because the account access no longer works. They go public unless the owner deletes them there.',
        },
      },
      ['success'],
    ),
    extraResponses: { 409: 'The network did not cancel a scheduled post, so the account stays connected (NATIVE_POSTS_REMAIN). stillScheduled lists the posts.' },
  },
  'POST /api/account/connect-url': {
    request: object({ provider: { type: 'string', enum: [...OAUTH_CONNECT_PROVIDERS] } }, ['provider']),
    response: success({ auth_url: { type: 'string', format: 'uri', description: 'https URL to open in a browser.' } }),
  },
  'POST /api/media/publish-existing': {
    request: object(
      {
        media: {
          oneOf: [
            object(
              { kind: { type: 'string', enum: ['upload'] }, uploadId: { type: 'string', format: 'uuid' } },
              ['kind', 'uploadId'],
            ),
            object(
              { kind: { type: 'string', enum: ['text'] } },
              ['kind'],
            ),
          ],
          description: 'kind upload: a completed signed upload (video, or a JPEG/PNG image up to 8 MB). kind text: no media uploaded, for text-only networks such as Blogger (title and description publish as the post); accepted only when every selected network is text-only. Inline base64 images (kind image) are refused with 400.',
        },
        title: str,
        description: str,
        personaId: str,
        publishing: object(
          {
            mode: { type: 'string', enum: ['scheduled', 'asap'] },
            providers: { type: 'array', items: str, minItems: 1 },
            accounts: { type: 'object', additionalProperties: strArray },
            schedule: object(
              {
                publishAt: {
                  type: 'string',
                  description: 'The one moment to publish (3h-30d ahead): with an offset, or wall-clock in timezone.',
                },
                timezone: str,
                scheduleMode: {
                  type: 'string',
                  enum: ['site'],
                  description: "Optional. Scheduled posts always publish from this site at publishAt, on every network including youtube, facebook and fanvue. Omit scheduleMode or send 'site'; 'native' is rejected with 400.",
                },
              },
              ['publishAt', 'timezone'],
            ),
            pinterestBoardId: { type: 'string', description: 'Pinterest board of this post. Omit it to use the default board chosen for the account.' },
          },
          ['mode', 'providers'],
        ),
        tags: strArray,
        privacyStatus: str,
        caption: str,
        firstComment: {
          type: 'string',
          minLength: 1,
          maxLength: 1000,
          description: 'Required when publishing.providers includes a network with a comment API (YouTube, Instagram, Bluesky, LinkedIn, Threads, Telegram): 400 with field "firstComment" when it is missing or blank. Networks that take no comment (Pinterest, 3Speak, Fanvue, Facebook, Blogger, Hashnode) skip it, so it is optional when only they are selected. Posted as a comment on the new post of each network that has a comment API; a failed comment never fails the post: the account result carries a warnings code. It cannot be pinned.',
        },
        thumbnailUploadId: {
          type: 'string',
          format: 'uuid',
          description: 'YouTube only, with media.kind upload: a completed JPEG or PNG upload (at most 2 MB) set as the custom thumbnail once the video is live. Rejected with 400 when youtube is not in publishing.providers. Single use like the video: 409 when another post already holds it, and it is removed after the post publishes (kept with the video while a failed post can be retried). YouTube needs a verified channel for custom thumbnails: when it refuses, the video stays live and the account result carries a THUMBNAIL_CHANNEL_UNVERIFIED or THUMBNAIL_FAILED warnings code.',
        },
        experimentAssignmentId: {
          type: 'string',
          format: 'uuid',
          description: 'mode scheduled, YouTube only: the assignmentId from POST /api/experiments/tests/next-variant. It must belong to the running test of this persona and one of the YouTube accounts of the post: 404 unknown, 409 when the test ended or another post already carries it.',
        },
        promptVersionId: {
          type: 'string',
          format: 'uuid',
          description: 'mode scheduled only: legacy prompt version UUID the post was written from. Never with promptRef.',
        },
        promptRef: {
          type: 'string',
          description: 'mode scheduled only: skill prompt reference followed (official:<slug>@sha256:<64hex> or local:<slug>@sha256:<64hex>). Never with promptVersionId.',
        },
        idempotencyKey: {
          type: 'string',
          description: 'Retry with the same key: scheduled replays the schedule, asap replays the recorded posts per account.',
        },
      },
      ['media', 'title', 'description', 'publishing'],
    ),
    response: success({
      mode: { type: 'string', enum: ['scheduled', 'asap'] },
      replayed: { type: 'boolean' },
      schedule: object({ id: str }),
      slots: {
        type: 'array',
        items: object({ id: str, slot_at: { type: 'string', format: 'date-time' }, title: str, status: str }),
      },
      mediaKind: { type: 'string', enum: ['upload', 'image', 'text'] },
      publishes: {
        type: 'array',
        items: object({ provider: str, success: { type: 'boolean' }, results: { type: 'array', items: anyObject } }),
      },
      logId: str,
      warnings: { type: 'array', items: anyObject, description: 'Never blocks the publish. account_needs_reconnect: reconnect the named accounts before the slot publishes. NEAR_DUPLICATE_COPY: the title and description are close to a recent post of the same persona, named in similarPost (id, title, similarity).' },
    }),
    extraResponses: {
      409: 'The video upload was already used to publish, is already scheduled, or is not completed yet.',
      410: 'The video upload expired before publishing. Mint a new one.',
      413: 'The finished video is over the 200 MB limit.',
      502: 'The video service is unavailable.',
      402: 'BETA_ACCESS_REQUIRED: the account has no active access window; publishing and scheduling are blocked. MONTHLY_POST_LIMIT_REACHED: reserved for a configured monthly post cap (limit, published, resetsAt). The beta allows 1000 posts per month, so this code returns once the account reaches it (limit, published, resetsAt).',
    },
  },
  ...metricsOperationSchemas({ success, object, anyObject, str }), ...videoOperationSchemas({ success, object, str }), ...promptOperationSchemas({ success, object, str }), ...personaCardOperationSchemas({ success, object, str }), ...personaBibleOperationSchemas({ success, object, str }), ...personaMemoryOperationSchemas({ success, object, str }), ...thumbnailTagsOperationSchemas({ success, object, str }), ...experimentTestOperationSchemas({ success, object, str }), ...videoScriptOperationSchemas({ success, object, str }), ...liveOperationSchemas({ success, object, str }), ...whopOperationSchemas({ success, object, str }),
  'GET /api/posts/[id]': {
    response: success({
      slot: anyObject,
      schedule: anyObject,
      persona: { ...object({ id: str, name: str }), nullable: true },
      prompt: { ...anyObject, nullable: true },
    }),
  },
  'GET /api/schedule/status': {
    query: [{ name: 'limit', required: false }, { name: 'from', required: false }, { name: 'to', required: false }, { name: 'personaId', required: false }, { name: 'mediaUrls', required: false, enum: ['true', 'false'], description: 'Send false when the list does not need media.url: every media.url is then null and the answer does not wait for storage. Default true.' }],
    response: success({
      upcoming: { type: 'array', items: anyObject },
      recent: { type: 'array', items: anyObject },
      slots: { type: 'array', items: anyObject, description: 'Range mode only: every slot with slot_at in [from, to).' },
      truncated: { type: 'boolean', description: 'Range mode only: true when the slot cap was hit.' },
    }),
  },
  'GET /api/persona/delete-preview': {
    query: personaIdQuery,
    response: success({
      persona: object({ id: str, name: str }),
      counts: object({
        ...fields(int, ['schedules', 'upcomingSlots', 'publishedSlots', 'failedSlots']),
      }),
    }),
  },
  'GET /api/persona/publishing-accounts': {
    query: personaIdQuery,
    response: success({ defaults: anyObject }),
  },
  'PUT /api/persona/publishing-accounts': {
    query: personaIdQuery,
    request: object({
      accounts: { type: 'object', additionalProperties: strArray, description: 'Account ids per provider.' },
    }, ['accounts']),
    response: success({ defaults: anyObject }),
  },
};
