import { SOCIAL_PROVIDERS as PROVIDERS } from '../../../shared/contracts/providers.ts';
import { UPLOAD_CONTENT_TYPES } from '../../../shared/contracts/upload-types.ts';

export function videoOperationSchemas({ success, object, str }) {
  return {
    'POST /api/videos/upload-url': {
      description:
        'Mint a signed upload: returns the uploadId, the signedUrl to PUT the bytes to directly, and the expiry. The upload is bound to the caller and carries a video (capped at 2GB) or a JPEG/PNG image (capped at 8 MB) for the image networks.',
      request: object(
        {
          contentType: { type: 'string', enum: [...UPLOAD_CONTENT_TYPES] },
          sizeBytes: { type: 'integer', minimum: 1, maximum: 2147483648 },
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
        402: 'BETA_ACCESS_REQUIRED: the account has not joined the closed beta; uploading for publishing is blocked. MONTHLY_POST_LIMIT_REACHED: reserved for a configured monthly post cap (limit, published, resetsAt). No cap is set in this beta, so this code is not returned and the product shows the limit as x.',
        413: 'Declared size over the 2GB video or 8 MB image limit.',
        502: 'The signed upload URL could not be created.',
      },
    },
    'POST /api/videos/uploads/[uploadId]/complete': {
      description:
        'Verify a signed upload after the PUT: the server checks the real content (magic bytes) and size, then marks it ready. Idempotent for an already-ready upload.',
      response: success({
        uploadId: str,
        status: { type: 'string', enum: ['ready'] },
        contentType: { type: 'string', enum: [...UPLOAD_CONTENT_TYPES] },
        sizeBytes: { type: 'integer' },
      }),
      extraResponses: {
        409: 'The upload was already consumed, or changed while being verified.',
        410: 'The upload expired before completion. Mint a new one.',
        413: 'The stored video is over the 2GB limit.',
      },
    },
    'POST /api/videos/publish-by-id': {
      description:
        'Publish a completed signed-upload video by uploadId — the remote replacement for publish_video (action: from_file). Single-use: one publish consumes the upload. Provider field rules mirror publish_video (action: from_file) (YouTube: title, description, tags, privacyStatus; Rumble/Fanvue: title, description; Pinterest: boardId plus description or caption; the rest: caption).',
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
        provider: { type: 'string', enum: PROVIDERS },
        results: { type: 'array', items: object({ accountId: str, success: { type: 'boolean' } }, ['accountId', 'success']) },
        successCount: { type: 'integer' },
        logId: str,
      }),
      extraResponses: {
        402: 'BETA_ACCESS_REQUIRED: the account has not joined the closed beta; publishing is blocked. MONTHLY_POST_LIMIT_REACHED: reserved for a configured monthly post cap (limit, published, resetsAt). No cap is set in this beta, so this code is not returned and the product shows the limit as x.',
        409: 'The upload is not completed yet, or was already used to publish.',
        410: 'The upload expired before publishing. Mint a new one.',
        413: 'The stored video is over the 2GB limit.',
      },
    },
  };
}
