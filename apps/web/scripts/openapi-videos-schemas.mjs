import { SOCIAL_PROVIDERS as PROVIDERS } from '../../../shared/contracts/providers.ts';
import { MAX_VIDEO_UPLOAD_BYTES, PERSONA_PHOTO_CONTENT_TYPES, UPLOAD_CONTENT_TYPES } from '../../../shared/contracts/upload-types.ts';

export function videoOperationSchemas({ success, object, str }) {
  return {
    'POST /api/videos/upload-url': {
      description:
        'Mint a signed upload: returns the uploadId, the signedUrl to PUT the bytes to directly, and the expiry. The PUT must send a Content-Type header equal to the declared contentType. The upload is bound to the caller and carries a video (capped at 200 MB) or a JPEG/PNG image (capped at 8 MB) for the image networks.',
      request: object(
        {
          contentType: { type: 'string', enum: [...UPLOAD_CONTENT_TYPES] },
          sizeBytes: { type: 'integer', minimum: 1, maximum: MAX_VIDEO_UPLOAD_BYTES },
        },
        ['contentType', 'sizeBytes'],
      ),
      response: success({
        uploadId: str,
        signedUrl: str,
        token: str,
        storagePath: str,
        expiresAt: str,
        maxBytes: { type: 'integer' },
      }),
      extraResponses: {
        402: 'BETA_ACCESS_REQUIRED: the account has no active access window; uploading for publishing is blocked. MONTHLY_POST_LIMIT_REACHED: reserved for a configured monthly post cap (limit, published, resetsAt). The beta allows 200 posts per month, so this code returns once the account reaches it (limit, published, resetsAt).',
        413: 'VIDEO_UPLOAD_TOO_LARGE: declared size over the 200 MB video or 8 MB image limit.',
        502: 'The signed upload URL could not be created.',
        503: 'STORAGE_NOT_CONFIGURED: media storage is not configured on this server.',
      },
    },
    'POST /api/videos/uploads/[uploadId]/complete': {
      description:
        'Verify a signed upload after the PUT: the server checks the real content (magic bytes) and size, then marks it ready. Idempotent for an already-ready upload.',
      response: success({
        uploadId: str,
        status: { type: 'string', enum: ['ready'] },
        contentType: { type: 'string', enum: [...UPLOAD_CONTENT_TYPES, ...PERSONA_PHOTO_CONTENT_TYPES] },
        sizeBytes: { type: 'integer' },
      }),
      extraResponses: {
        409: 'The upload was already consumed, or changed while being verified.',
        410: 'The upload expired before completion. Mint a new one.',
        413: 'VIDEO_UPLOAD_TOO_LARGE: the stored video is over the 200 MB limit.',
        502: 'VIDEO_UPLOAD_STORAGE_FAILED: media storage is unavailable. Retry.',
        503: 'STORAGE_NOT_CONFIGURED: media storage is not configured on this server.',
      },
    },
    'POST /api/videos/publish-by-id': {
      description:
        'Queue a completed signed upload (video, or a JPEG/PNG for an image network) for publishing by uploadId. The route answers at once with a slot due now (status ready): poll GET /api/posts/{slot.id} for the publish results. Single-use: the publish consumes the upload. Provider field rules: YouTube: title, description, tags, privacyStatus; Rumble/Fanvue: title, description; Pinterest: boardId plus description or caption; the rest: caption.',
      request: object(
        {
          uploadId: str,
          provider: { type: 'string', enum: PROVIDERS },
          accountIds: { type: 'array', items: str, minItems: 1 },
          title: str,
          description: str,
          tags: { type: 'array', items: str },
          privacyStatus: { type: 'string', enum: ['public', 'private', 'unlisted'] },
          caption: str,
          boardId: str,
          firstComment: { type: 'string', maxLength: 1000, description: 'Posted as a comment on the new post when the network has a comment API (YouTube, Instagram, Bluesky, LinkedIn, Threads, Facebook, Telegram); ignored otherwise. A failed comment never fails the post: the account result carries a warnings code.' },
        },
        ['uploadId', 'provider', 'accountIds'],
      ),
      response: success({
        status: { type: 'string', enum: ['queued'] },
        provider: { type: 'string', enum: PROVIDERS },
        slot: object({ id: str, slotAt: str, status: { type: 'string', enum: ['ready'] } }, ['id', 'slotAt', 'status']),
        logId: str,
      }),
      extraResponses: {
        402: 'BETA_ACCESS_REQUIRED: the account has no active access window; publishing is blocked. MONTHLY_POST_LIMIT_REACHED: reserved for a configured monthly post cap (limit, published, resetsAt). The beta allows 200 posts per month, so this code returns once the account reaches it (limit, published, resetsAt).',
        409: 'The upload is not completed yet, was already used to publish, or a scheduled post already holds it.',
        410: 'The upload expired before publishing. Mint a new one.',
        413: 'VIDEO_UPLOAD_TOO_LARGE: the stored video is over the 200 MB limit.',
        502: 'VIDEO_UPLOAD_STORAGE_FAILED: media storage is unavailable. Retry.',
        503: 'STORAGE_NOT_CONFIGURED: media storage is not configured on this server.',
      },
    },
  };
}
