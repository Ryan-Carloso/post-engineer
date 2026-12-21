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
    'publish_upload is only for an upload this agent just completed with create_upload; publish_existing is for any upload that already existed, and it is the only one that schedules or reaches several networks in one call. ' +
    `publish_existing: a completed upload (uploadId)${remote ? '' : ' or a local image (imagePath)'}, with an optional thumbnailUploadId (a JPEG/PNG upload) as the YouTube custom thumbnail, to every network of its accounts in one call (images: ${IMAGE_PROVIDERS.join('/')} only; Dev.to publishes image articles from title and description, never video; YouTube and the other networks take video), with mode asap (now) or scheduled (once, at publishAt; scheduled posts accept a promptVersionId for experiments). ` +
    'YouTube needs title, description, tags and privacyStatus; Rumble, Fanvue and Dev.to need title and description; the other networks a caption (publish_existing uses description). ' +
    'Publishing needs an active account: the first 30 accounts are admitted at signup, and with no active access window (seats taken, revoked or ended) the call fails with BETA_ACCESS_REQUIRED and names the Discord invite. ' +
    'publish_existing compares the title and description with the same persona\'s recent posts: a near copy still publishes, and the result carries a NEAR_DUPLICATE_COPY warning naming the similar post. ' +
    'The publish_existing answer carries the idempotencyKey that was used: retry a timed-out call with that key and the original result is replayed instead of publishing again. ' +
    `${nowOrScheduled} take no key, so a timed-out call is not safe to retry blindly: check posts (action: list) before publishing again. ` +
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
        'persona, mediaKind, title, description, mode, uploadId (mediaKind upload) or imagePath (mediaKind image), and firstComment when a target network takes comments',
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
