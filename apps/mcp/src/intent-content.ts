import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { actionDescription, registerActionTool, type ActionOptions, offeredSpecs } from './action-tool.js';
import type { PostEngineerClient } from './client.js';
import { personaRefShape, withAccountIds, withPersona } from './refs.js';
import { CompleteVideoUploadShape, CreateVideoUploadShape, PublishUploadedVideoShape } from './publish-uploaded-shape.js';
import { PublishExistingRemoteShape, PublishExistingShape } from './publish-existing-shape.js';
import { FIRST_COMMENT_PROVIDERS, IMAGE_PROVIDERS } from './contracts/providers.js';
import { handlePublishExisting } from './tools-publish-existing.js';
import { DESTRUCTIVE, titled } from './tool-annotations.js';
import { PublishVideoDirectShape, handlePublishVideoDirect } from './tools.js';
import { handleCompleteVideoUpload, handleCreateVideoUpload, handlePublishUploadedVideo } from './tools-publish-uploaded.js';

const PUBLISH_SPECS = {
  from_file: PublishVideoDirectShape,
  create_upload: CreateVideoUploadShape,
  complete_upload: CompleteVideoUploadShape,
  publish_upload: PublishUploadedVideoShape,
  publish_existing: personaRefShape(PublishExistingShape),
};

function publishDescription(remote: boolean): string {
  const nowOrScheduled = remote ? 'publish_upload' : 'from_file and publish_upload';
  return (
    `Publish media you made elsewhere. Every publish action takes persona (a name or id). accounts (names or ids from accounts (action: list)) is required when the video comes from a local file or a direct upload, and optional on publish_existing, which falls back to the persona's bound accounts; every account must be bound to the persona. A firstComment is required when a target account is on a network that posts one (${FIRST_COMMENT_PROVIDERS.join(', ')}). ` +
    (remote ? '' : 'from_file: a local video (.mp4 or .mov) is uploaded straight to storage and queued to publish now. ') +
    `create_upload → complete_upload → publish_upload: a signed upload, video or JPEG/PNG (PUT straight to storage, never via this server; expires in 15 min), queued to publish now; publishing consumes it. ` +
    `${nowOrScheduled} answer at once with a postId due now: nothing is live yet: poll posts (action: get, postId) until it is published or failed. ` +
    'publish_upload is only for the upload this agent just completed; publish_existing handles older uploads, schedules and several networks in one call. ' +
    `publish_existing: a completed upload (uploadId)${remote ? '' : ', a local image (imagePath)'} or text (mediaKind text, no upload or image, for text-only networks such as Blogger), with an optional thumbnailUploadId (JPEG/PNG upload) as the YouTube custom thumbnail, to every account's network in one call (images: ${IMAGE_PROVIDERS.join('/')} only; YouTube and the other networks take video), with mode asap (now) or scheduled (once, at publishAt; scheduled posts accept a promptVersionId for experiments). ` +
    'YouTube needs title, description, tags and privacyStatus; Rumble, Fanvue and Blogger title and description; the other networks a caption (publish_existing uses description). Text-only networks (Blogger) take mediaKind text only and cannot mix with media networks. ' +
    'Publishing needs an active account: the first 30 accounts are admitted at signup; without an active access window (seats taken, revoked or ended) the call fails with BETA_ACCESS_REQUIRED naming the Discord invite. ' +
    'publish_existing compares title and description with the same persona\'s recent posts: a near copy still publishes, with a NEAR_DUPLICATE_COPY warning naming the similar post. ' +
    'The publish_existing answer returns the idempotencyKey used: retry a timed-out call with it to replay the original result instead of publishing again. ' +
    `${nowOrScheduled} take no key, so check posts (action: list) before retrying a timed-out call. ` +
    'A result with errorCode publish_unknown must NOT be retried: the post may be live, check the account first.'
  );
}

export function registerContentTools(server: McpServer, client: PostEngineerClient, remote: boolean): void {
  const publishOptions: ActionOptions<typeof PUBLISH_SPECS> = remote
    ? { unavailable: ['from_file'], variants: { publish_existing: personaRefShape(PublishExistingRemoteShape) } }
    : { variants: { publish_existing: personaRefShape(PublishExistingShape) } };
  registerActionTool(
    server,
    'publish_video',
    actionDescription(publishDescription(remote), offeredSpecs(PUBLISH_SPECS, publishOptions), {
      publish_existing:
        'persona, mediaKind (upload|image|text), title, description, mode, uploadId or imagePath, firstComment for comment networks',
    }),
    PUBLISH_SPECS,
    titled(DESTRUCTIVE, 'Publish a video'),
    {
      from_file: (args) =>
        withPersona(client, args, (resolved) => withAccountIds(client, resolved, (ids) => handlePublishVideoDirect(client, ids))),
      create_upload: async (args) => handleCreateVideoUpload(client, args),
      complete_upload: async (args) => handleCompleteVideoUpload(client, args),
      publish_upload: (args) =>
        withPersona(client, args, (resolved) => withAccountIds(client, resolved, (ids) => handlePublishUploadedVideo(client, ids))),
      publish_existing: (args) => withPersona(client, args, (resolved) => handlePublishExisting(client, resolved)),
    },
    publishOptions,
  );
}
