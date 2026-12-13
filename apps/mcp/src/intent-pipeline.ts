import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { actionDescription, actionShape, byAction } from './action-tool.js';
import type { PostEngineerClient } from './client.js';
import { PipelineStatusSchema } from './contracts/pipeline.js';
import { PIPELINE_OUTPUT_MAX, PIPELINE_REJECT_COMMENT_MAX, PipelineNodeSchema } from './contracts/persona-pipeline.js';
import { claimPersonaPipelineItem, enqueuePersonaPipelineItem, rejectPersonaPipelineItem, submitPersonaPipelineItem } from './client-persona-pipeline.js';
import { YOUTUBE_THUMBNAIL_MAX_MB } from './contracts/thumbnail.js';
import { PERSONA_REF, withOptionalPersona, withPersona } from './refs.js';
import { DESTRUCTIVE, titled } from './tool-annotations.js';
import { handleLibraryCall } from './tools-call.js';

const CreatePipelinePostShape = {
  persona: PERSONA_REF,
  title: z.string().trim().min(1).max(200).describe('Title of the pipeline post.'),
  description: z
    .string()
    .trim()
    .min(1)
    .max(5000)
    .describe('Required publish copy: the video description and caption sent to every network.'),
  pinterestBoardId: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .optional()
    .describe('Pinterest board id. Required when the persona publishes to Pinterest.'),
};

const UpdatePipelineStatusShape = {
  postId: z.string().uuid().describe('Pipeline post id from pipeline_posts (action: create or list).'),
  status: PipelineStatusSchema.describe('Next pipeline status. The post stays put when the key is not scoped to this persona.'),
  script: z.string().trim().min(1).max(20000).optional().describe('Script text. Required when moving to script_awaiting_approval.'),
  error: z.string().trim().min(1).max(1000).optional().describe('Failure message. Required when moving to prompt_failed.'),
  reason: z.string().trim().min(1).max(1000).optional().describe('Why the owner rejected the post. Owners only.'),
  uploadId: z.string().min(1).optional().describe('Completed upload id. Required when moving to video_awaiting_approval.'),
  thumbnailUploadId: z
    .string()
    .uuid()
    .optional()
    .describe(`Optional with video_awaiting_approval: a completed JPEG or PNG upload (max ${YOUTUBE_THUMBNAIL_MAX_MB} MB) shown on the card and sent to YouTube as the video's custom thumbnail when the post publishes.`),
  publishAt: z.string().datetime().optional().describe('When the existing scheduler should publish. Used when moving to scheduled.'),
  publishNow: z.boolean().optional().describe('Publish as soon as the scheduler runs. An approval-mode key holds the post for you instead.'),
};

const ListPipelinePostsShape = {
  persona: PERSONA_REF.optional().describe('Only posts of this persona. Omit to list every persona this key can access.'),
};

const EnqueuePipelineItemShape = {
  persona: PERSONA_REF,
  text: z.string().trim().min(1).max(PIPELINE_OUTPUT_MAX).optional().describe('Optional text stored on the new item.'),
};

const ClaimPipelineItemShape = {
  persona: PERSONA_REF,
  nodeId: PipelineNodeSchema.shape.id.describe('Node id on the persona pipeline graph.'),
};

const SubmitPipelineItemShape = {
  itemId: z.string().uuid().describe('Pipeline item id from claim or enqueue.'),
  text: z.string().trim().min(1).max(PIPELINE_OUTPUT_MAX).describe('Output text. The item moves along its forward edge, or finishes on a schedule node.'),
};

const RejectPipelineItemShape = {
  itemId: z.string().uuid().describe('Pipeline item id from claim.'),
  comment: z.string().trim().min(1).max(PIPELINE_REJECT_COMMENT_MAX).describe('Why it was rejected. The item returns to that node\'s reject target, or fails once the loop cap is passed.'),
};

const PIPELINE_SPECS = {
  create: CreatePipelinePostShape,
  list: ListPipelinePostsShape,
  update_status: UpdatePipelineStatusShape,
  enqueue: EnqueuePipelineItemShape,
  claim: ClaimPipelineItemShape,
  submit: SubmitPipelineItemShape,
  reject: RejectPipelineItemShape,
};

export function registerPipelineTools(server: McpServer, client: PostEngineerClient): void {
  server.tool(
    'pipeline_posts',
    actionDescription(
      'Pipeline posts and the per-persona pipeline queue. create: start a post for a persona (title and description; pinterestBoardId when the persona publishes to Pinterest). list: the posts of one persona, or every persona the key can see. update_status: move a post to a new status; script carries the approved script text, uploadId the finished video upload, thumbnailUploadId an optional YouTube thumbnail upload, publishAt the scheduled time. enqueue: put an item on the start node of the persona pipeline graph. claim: take the next ready item at a node (a claimed item stays locked until its lease ends). submit: move the claimed item to the next node. reject: send it to the human-approval reject target with a comment, or fail it past the loop cap. A key scoped to another persona returns 403 and nothing moves. This server never generates media.',
      PIPELINE_SPECS,
    ),
    actionShape(PIPELINE_SPECS),
    titled(DESTRUCTIVE, 'Run the persona pipeline'),
    byAction(
      {
        create: async (args) =>
          withPersona(client, args, (resolved) =>
            handleLibraryCall(
              () => client.createPipelinePost({ personaId: resolved.personaId, title: resolved.title, description: resolved.description, pinterestBoardId: resolved.pinterestBoardId }),
              'creating pipeline post',
            ),
          ),
        list: async (args) =>
          withOptionalPersona(client, args, (resolved) =>
            handleLibraryCall(() => client.listPipelinePosts(resolved.personaId), 'listing pipeline posts'),
          ),
        update_status: async (args) =>
          handleLibraryCall(
            () =>
              client.updatePipelineStatus(args.postId, {
                status: args.status,
                script: args.script,
                error: args.error,
                reason: args.reason,
                uploadId: args.uploadId,
                thumbnailUploadId: args.thumbnailUploadId,
                publishAt: args.publishAt,
                publishNow: args.publishNow,
              }),
            'updating pipeline status',
          ),
        enqueue: async (args) =>
          withPersona(client, args, (resolved) =>
            handleLibraryCall(() => enqueuePersonaPipelineItem(client, resolved.personaId, resolved.text), 'enqueueing pipeline item'),
          ),
        claim: async (args) =>
          withPersona(client, args, (resolved) =>
            handleLibraryCall(() => claimPersonaPipelineItem(client, resolved.personaId, resolved.nodeId), 'claiming pipeline item'),
          ),
        submit: async (args) =>
          handleLibraryCall(() => submitPersonaPipelineItem(client, args.itemId, args.text), 'submitting pipeline item'),
        reject: async (args) =>
          handleLibraryCall(() => rejectPersonaPipelineItem(client, args.itemId, args.comment), 'rejecting pipeline item'),
      },
      PIPELINE_SPECS,
      'pipeline_posts',
    ),
  );
}
