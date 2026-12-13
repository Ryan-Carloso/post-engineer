import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { actionDescription, actionShape, byAction } from './action-tool.js';
import type { PostEngineerClient } from './client.js';
import { PipelineStatusSchema } from './contracts/pipeline.js';
import {
  PIPELINE_DECISIONS,
  PIPELINE_DEFAULT_SLUG,
  PIPELINE_REJECT_COMMENT_MAX,
  PipelineNodeSchema,
  PipelinePayloadListSchema,
  PipelinePayloadSchema,
  PipelineSlugSchema,
} from './contracts/persona-pipeline.js';
import { claimPersonaPipelineItem, decidePersonaPipelineItem, enqueuePersonaPipelineItem, rejectPersonaPipelineItem, submitPersonaPipelineItem } from './client-persona-pipeline.js';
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

const PIPELINE_FIELD = PipelineSlugSchema.optional().describe(
  `Slug of the persona pipeline. Omit for the persona's default pipeline (is_default); ${PIPELINE_DEFAULT_SLUG} is only the fallback when none is set.`,
);

const EnqueuePipelineItemShape = {
  persona: PERSONA_REF,
  pipeline: PIPELINE_FIELD,
  item: PipelinePayloadSchema.optional().describe('Payload of the new item: text, links or media (at least one). Omit for an empty item.'),
  text: PipelinePayloadSchema.shape.text.describe('Deprecated alias for item with a single text. Send item or text, not both.'),
};

const ClaimPipelineItemShape = {
  persona: PERSONA_REF,
  nodeId: PipelineNodeSchema.shape.id.describe('Node id on the persona pipeline graph.'),
  pipeline: PIPELINE_FIELD,
};

const SubmitPipelineItemShape = {
  itemId: z.string().uuid().describe('Pipeline item id from claim or enqueue.'),
  items: PipelinePayloadListSchema.optional().describe(
    'The finished work: 1-10 payloads of text, links or media. One payload moves the claimed item itself; N payloads fan out into N child items on the next step.',
  ),
  text: PipelinePayloadSchema.shape.text.describe('Deprecated alias for items with a single text. Send items or text, not both.'),
};

const RejectPipelineItemShape = {
  itemId: z.string().uuid().describe('Pipeline item id from claim.'),
  comment: z.string().trim().min(1).max(PIPELINE_REJECT_COMMENT_MAX).describe('Why it was rejected. The item returns to that node\'s reject target, or fails once the loop cap is passed.'),
};

const DecidePipelineItemShape = {
  itemId: z.string().uuid().describe('Pipeline item id parked at a human_approval node.'),
  decision: z.enum(PIPELINE_DECISIONS).describe('approve moves the item on to the next step. reject sends it back to the gate\'s reject target, or fails it when the graph has none.'),
  comment: z
    .string()
    .trim()
    .min(1)
    .max(PIPELINE_REJECT_COMMENT_MAX)
    .optional()
    .describe('Why. Stored on the item and kept with it.'),
};

const PIPELINE_SPECS = {
  create: CreatePipelinePostShape,
  list: ListPipelinePostsShape,
  update_status: UpdatePipelineStatusShape,
  enqueue: EnqueuePipelineItemShape,
  claim: ClaimPipelineItemShape,
  submit: SubmitPipelineItemShape,
  reject: RejectPipelineItemShape,
  decide: DecidePipelineItemShape,
};

export function registerPipelineTools(server: McpServer, client: PostEngineerClient): void {
  server.tool(
    'pipeline_posts',
    actionDescription(
      'Pipeline posts and the per-persona pipeline queue. create: start a post for a persona (title and description; pinterestBoardId when the persona publishes to Pinterest). list: the posts of one persona, or every persona the key can see. update_status: move a post to a new status; script carries the approved script text, uploadId the finished video upload, thumbnailUploadId an optional YouTube thumbnail upload, publishAt the scheduled time. enqueue: put a payload on the start node of a pipeline. claim: take the next ready item at a node (a claimed item stays locked until its lease ends). submit: hand in the finished work as items; one item moves the claimed item itself and N items fan out into N children on the next step. reject: send the item to the node\'s reject target with a comment, or fail it past the loop cap. decide: answer a human_approval gate; approve moves the item on, reject sends it back or fails it and keeps the comment. enqueue and claim take a pipeline slug and fall back to the default pipeline. A key scoped to another persona returns 403 and nothing moves. This server never generates media.',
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
            handleLibraryCall(
              () =>
                enqueuePersonaPipelineItem(client, resolved.personaId, {
                  pipeline: resolved.pipeline,
                  item: resolved.item ?? (args.text === undefined ? undefined : { text: args.text }),
                }),
              'enqueueing pipeline item',
            ),
          ),
        claim: async (args) =>
          withPersona(client, args, (resolved) =>
            handleLibraryCall(() => claimPersonaPipelineItem(client, resolved.personaId, resolved.nodeId, resolved.pipeline), 'claiming pipeline item'),
          ),
        submit: async (args) => {
          const items = args.items ?? (args.text === undefined ? undefined : [{ text: args.text }]);
          if (items === undefined) {
            return {
              content: [{ type: 'text', text: 'submit needs items: 1-10 payloads of text, links or media.' }],
              isError: true,
            } as const;
          }
          return handleLibraryCall(() => submitPersonaPipelineItem(client, args.itemId, items), 'submitting pipeline item');
        },
        reject: async (args) => handleLibraryCall(() => rejectPersonaPipelineItem(client, args.itemId, args.comment), 'rejecting pipeline item'),
        decide: async (args) =>
          handleLibraryCall(() => decidePersonaPipelineItem(client, args.itemId, args.decision, args.comment), 'deciding pipeline item'),
      },
      PIPELINE_SPECS,
      'pipeline_posts',
    ),
  );
}
