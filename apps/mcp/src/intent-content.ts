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
    `Publish media. Every action takes persona; accounts (names/ids from accounts (action: list)) is required for local-file/direct uploads, optional on publish_existing (defaults to the persona's bound accounts); accounts must be bound to the persona. A firstComment is required on networks that post one (${FIRST_COMMENT_PROVIDERS.join(', ')}). ` +
    (remote ? '' : 'from_file: a local .mp4/.mov video uploads to storage, queued to publish now. ') +
    `create_upload → complete_upload → publish_upload: a signed video or JPEG/PNG upload (PUT to storage; expires in 15 min), queued to publish now, consumed on publish. ` +
    `${nowOrScheduled} answer at once with a postId due now: nothing is live yet: poll posts (action: get, postId) until published/failed. ` +
    'publish_upload only takes a just-completed create_upload upload; publish_existing takes existing uploads or text and alone schedules or reaches several networks at once. ' +
    `publish_existing: a completed upload (uploadId)${remote ? '' : ' or a local image (imagePath)'} or text (mediaKind text, Blogger), with optional thumbnailUploadId (JPEG/PNG upload) as YouTube custom thumbnail, to all its accounts' networks at once (images: ${IMAGE_PROVIDERS.join('/')} only; Ghost, Dev.to and Hashnode images only, Blogger text only, YouTube and the other networks take video). publish_existing needs mode: asap publishes now, scheduled publishes once at publishAt (3h-30d ahead, optional scheduleMode native or site); a scheduled post accepts promptRef from a skill (validated against the bundled official manifest; legacy promptVersionId accepted), or skillPath on local stdio to hash a skill directory at use time. ` +
    'YouTube needs title, description, tags and privacyStatus; Fanvue, Ghost, WordPress, Blogger, Dev.to and Hashnode title and description (Ghost, Dev.to and Hashnode: one image/post; Blogger: text only, never mixed with media networks); other networks a caption (publish_existing uses description). ' +
    'Publishing needs active access: the first 30 accounts are admitted at signup; without an access window it fails BETA_ACCESS_REQUIRED naming the WhatsApp group invite. ' +
    'publish_existing warns NEAR_DUPLICATE_COPY (naming the similar post) on a near-copy title/description; it still publishes. ' +
    'publish_existing returns the idempotencyKey used: retry with it to replay the original result. ' +
    `${nowOrScheduled} take no key, so a timed-out call is not safe to retry blindly: check posts (action: list) first. ` +
    'errorCode publish_unknown must NOT be retried: it may be live.'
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
        'persona, mode (asap|scheduled), mediaKind (upload|image|text), title, description, publishAt for scheduled, uploadId or imagePath, uploadIds or imagePaths for a photo carousel, firstComment for comment networks',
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
      publish_existing: (args) => withPersona(client, args, (resolved) => handlePublishExisting(client, resolved, remote)),
    },
    publishOptions,
  );
}
