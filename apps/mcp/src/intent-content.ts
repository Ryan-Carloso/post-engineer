import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { actionDescription, registerActionTool, type ActionOptions, offeredSpecs } from './action-tool.js';
import type { PostEngineerClient } from './client.js';
import { personaRefShape, withAccountIds, withOptionalPersona, withPersona } from './refs.js';
import { CompleteVideoUploadShape, CreateVideoUploadShape, PublishUploadedVideoShape } from './publish-uploaded-shape.js';
import { PublishExistingRemoteShape, PublishExistingShape } from './publish-existing-shape.js';
import { FIRST_COMMENT_PROVIDERS, IMAGE_PROVIDERS } from './contracts/providers.js';
import { handlePublishExisting } from './tools-publish-existing.js';
import { DESTRUCTIVE, READ_ONLY_LOCAL, titled } from './tool-annotations.js';
import { PublishVideoDirectShape, handlePublishVideoDirect } from './tools.js';
import { PromptComparisonShape, handlePromptComparison } from './tools-experiments.js';
import { handleCompleteVideoUpload, handleCreateVideoUpload, handlePublishUploadedVideo } from './tools-publish-uploaded.js';

const EXPERIMENTS_SPECS = { results: PromptComparisonShape };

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
    `${nowOrScheduled} answer at once with a slotId due now: nothing is live yet, so poll posts (action: get, slotId) until it is published or failed, and read the per-account results and links there. ` +
    'publish_upload is only for an upload this agent just completed with create_upload; publish_existing is for any upload that already existed, and it is the only one that schedules or reaches several networks in one call. ' +
    `publish_existing: a completed upload (uploadId)${remote ? '' : ' or a local image (imagePath)'}, with an optional thumbnailUploadId (a JPEG/PNG upload) as the YouTube custom thumbnail, to every network of its accounts in one call (images: ${IMAGE_PROVIDERS.join('/')} only; YouTube and the other networks take video), with mode asap (now) or scheduled (once, at publishAt; scheduled posts accept a promptVersionId for experiments). ` +
    'YouTube needs title, description, tags and privacyStatus; Rumble and Fanvue title and description; the other networks a caption (publish_existing uses description). ' +
    'Publishing needs an active account: the first 30 accounts are admitted at signup, and while the account has no active access window (seats taken, revoked or ended), the call fails with BETA_ACCESS_REQUIRED and names the Discord invite. ' +
    'publish_existing compares the title and description with the same persona\'s recent posts: a near copy still publishes, and the result carries a NEAR_DUPLICATE_COPY warning naming the similar post, so vary the next posts. ' +
    'The publish_existing answer carries the idempotencyKey that was used: retry a timed-out call with that key and the original result is replayed instead of publishing again. ' +
    `${nowOrScheduled} take no key, so a timed-out call is not safe to retry blindly: check posts (action: list) before publishing again. ` +
    'A result with errorCode publish_unknown must NOT be retried: the post may be live, check the account first.'
  );
}

export function registerContentTools(server: McpServer, client: PostEngineerClient, remote: boolean): void {
  registerActionTool(
    server,
    'experiments',
    actionDescription(
      'Experiments compare prompts, read-only. Every post scheduled with a promptVersionId (the versionId that prompts (action: get) returns) records that prompt version. results: per publishing account (never across accounts), each prompt version with its post count, median views, lift (views divided by the median of the account\'s other posts; above 1 beats the account) and a sign-test label: insufficient (fewer than 5 posts), no_signal, indicative or clear. Posts made without a prompt form the "no prompt" group. The clear and indicative thresholds are corrected for the number of prompts compared: they are divided by the number of groups of the account with at least 5 posts (the "no prompt" group included). Never call a prompt the winner unless the label is clear. To compare prompts fairly, rotate them round-robin on the same account, swap their posting times, and schedule at least 10 posts per prompt: 5 posts only lift a prompt out of insufficient, and even a unanimous lead needs 6 posts to be clear with one group and 8 with five. Each result also lists views (one number per video) and publishFailures (failed and attempted publishes of that prompt version over the same period).',
      EXPERIMENTS_SPECS,
    ),
    EXPERIMENTS_SPECS,
    titled(READ_ONLY_LOCAL, 'Compare prompts'),
    {
      results: (args) => withOptionalPersona(client, args, (resolved) => handlePromptComparison(client, resolved)),
    },
  );

  const publishOptions: ActionOptions<typeof PUBLISH_SPECS> = remote
    ? { unavailable: ['from_file'], variants: { publish_existing: personaRefShape(PublishExistingRemoteShape) } }
    : { variants: { publish_existing: personaRefShape(PublishExistingShape) } };
  registerActionTool(
    server,
    'publish_video',
    actionDescription(publishDescription(remote), offeredSpecs(PUBLISH_SPECS, publishOptions), {
      publish_existing:
        'persona, mediaKind, title, description, mode, uploadId (mediaKind upload) or imagePath (mediaKind image), noPrompt true with mode asap, exactly one of promptVersionId and noPrompt with mode scheduled, and firstComment when a target network takes comments',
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
