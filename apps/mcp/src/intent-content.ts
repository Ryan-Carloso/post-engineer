import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { actionDescription, actionShape, byAction, type ActionOptions, offeredSpecs } from './action-tool.js';
import type { PostEngineerClient } from './client.js';
import { personaRefShape, withPersona } from './refs.js';
import { CompleteVideoUploadShape, CreateVideoUploadShape, PublishUploadedVideoShape } from './publish-uploaded-shape.js';
import { PublishExistingRemoteShape, PublishExistingShape } from './publish-existing-shape.js';
import { IMAGE_PROVIDERS } from './contracts/providers.js';
import { handlePublishExisting } from './tools-publish-existing.js';
import { DESTRUCTIVE, READ_ONLY, titled } from './tool-annotations.js';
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

export function registerContentTools(server: McpServer, client: PostEngineerClient, remote: boolean): void {
  server.tool(
    'experiments',
    actionDescription(
      'Experiments compare prompts. Every post scheduled with a promptVersionId (the versionId that prompts (action: get) returns) records that prompt version. results: per publishing account (never across accounts), each prompt version with its post count, median views, lift (views divided by the median of the account\'s other posts; above 1 beats the account) and a sign-test label: insufficient (fewer than 5 posts), no_signal, indicative or clear. Posts made without a prompt form the "no prompt" group. The clear and indicative thresholds are corrected for the number of prompts compared: they are divided by the number of groups of the account with at least 5 posts (the "no prompt" group included). Never call a prompt the winner unless the label is clear. To compare any number of prompts fairly, rotate them round-robin on the same account, swap their posting times, and schedule at least 10 posts per prompt: 5 posts only lift a prompt out of insufficient, and even a unanimous lead needs 6 posts to be clear with one group and 8 with five. Each result also lists views (one number per video) and publishFailures (failed and attempted publishes of that prompt version over the same period). Pass personaId to count only the posts of one persona; a persona-scoped key counts only its own personas and can only narrow to one of them.',
      EXPERIMENTS_SPECS,
    ),
    actionShape(EXPERIMENTS_SPECS),
    titled(READ_ONLY, 'List and manage experiments'),
    byAction(
      {
        results: async (args) => handlePromptComparison(client, args),
      },
      EXPERIMENTS_SPECS,
      'experiments',
    ),
  );

  const publishOptions: ActionOptions<typeof PUBLISH_SPECS> = remote
    ? { unavailable: ['from_file'], variants: { publish_existing: personaRefShape(PublishExistingRemoteShape) } }
    : { variants: { publish_existing: personaRefShape(PublishExistingShape) } };
  server.tool(
    'publish_video',
    actionDescription(
      `Publish media you made elsewhere. Every publish action requires a persona (publish_existing takes persona by name or id; ${remote ? 'publish_upload takes' : 'from_file and publish_upload take'} personaId), and target accounts must be bound to that persona. A firstComment is required on comment networks (YouTube, Instagram, Bluesky, LinkedIn, Threads, Facebook, Telegram). ${remote ? '' : 'from_file: a local video (.mp4 or .mov) is uploaded straight to storage and queued to publish now. '}create_upload → complete_upload → publish_upload: a signed upload, video or JPEG/PNG (PUT straight to storage, never via this server; expires in 15 min), queued to publish now; publishing consumes it. ${remote ? 'publish_upload' : 'from_file and publish_upload'} answer at once with a post id due now: nothing is live yet, so poll posts (action: get) with that id until it is published or failed, and read the per-account results and links there. publish_existing: a completed upload (uploadId)${remote ? '' : ' or a local image (imagePath)'}, with an optional thumbnailUploadId (a JPEG/PNG upload) as the YouTube custom thumbnail, to every network of its accounts in one call (images: ${IMAGE_PROVIDERS.join('/')} only; YouTube and the other networks take video), with mode asap (now) or scheduled (once, at publishAt; scheduled posts accept a promptVersionId for experiments). Publishing needs an active account: until the account is admitted to the closed beta (request access on Discord), or when the subscription is not active, the call fails with BETA_ACCESS_REQUIRED or SUBSCRIPTION_INACTIVE and names the contact link. YouTube needs title, description, tags and privacyStatus; Rumble and Fanvue title and description; the other networks a caption (publish_existing uses description). publish_existing compares the title and description with the same persona's recent posts: a near copy still publishes, and the result carries a NEAR_DUPLICATE_COPY warning naming the similar post, so vary the next posts. publish_existing accepts an idempotencyKey: if a call to it times out, retry with the same key and the original result is replayed. ${remote ? 'publish_upload takes' : 'from_file and publish_upload take'} no key, so a timed-out call is not safe to retry blindly: check posts (action: list) before publishing again. A result with errorCode publish_unknown must NOT be retried: the post may be live, check the account first.`,
      offeredSpecs(PUBLISH_SPECS, publishOptions),
    ),
    actionShape(offeredSpecs(PUBLISH_SPECS, publishOptions)),
    titled(DESTRUCTIVE, 'Publish a video'),
    byAction(
      {
        from_file: async (args) => handlePublishVideoDirect(client, args),
        create_upload: async (args) => handleCreateVideoUpload(client, args),
        complete_upload: async (args) => handleCompleteVideoUpload(client, args),
        publish_upload: async (args) => handlePublishUploadedVideo(client, args),
        publish_existing: (args) => withPersona(client, args, (resolved) => handlePublishExisting(client, resolved)),
      },
      PUBLISH_SPECS,
      'publish_video',
      publishOptions,
    ),
  );
}
