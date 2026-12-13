import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { actionDescription, actionShape, byAction } from './action-tool.js';
import type { PostEngineerClient } from './client.js';
import {
  PIPELINE_DEFAULT_SLUG,
  PipelineNodeSchema,
  PipelinePayloadListSchema,
  PipelinePayloadSchema,
  PipelineSlugSchema,
} from './contracts/persona-pipeline.js';
import { claimPersonaPipelineItem, enqueuePersonaPipelineItem, readPersonaPipeline, submitPersonaPipelineItem } from './client-persona-pipeline.js';
import { PERSONA_REF, withPersona } from './refs.js';
import { DESTRUCTIVE, titled } from './tool-annotations.js';
import { handleLibraryCall } from './tools-call.js';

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
  itemId: z.string().uuid().describe('Pipeline item id from claim.'),
  claimToken: z.string().uuid().describe('The claimToken the claim returned for this item; a stale token is refused.'),
  items: PipelinePayloadListSchema.optional().describe(
    'The finished work: 1-10 payloads of text, links or media. One payload moves the claimed item itself; N payloads fan out into N child items on the next step.',
  ),
  text: PipelinePayloadSchema.shape.text.describe('Deprecated alias for items with a single text. Send items or text, not both.'),
};

const QueuePipelineShape = {
  persona: PERSONA_REF,
  pipeline: PIPELINE_FIELD,
};

const PIPELINE_SPECS = {
  enqueue: EnqueuePipelineItemShape,
  claim: ClaimPipelineItemShape,
  submit: SubmitPipelineItemShape,
  queue: QueuePipelineShape,
};

export function registerPipelineTools(server: McpServer, client: PostEngineerClient): void {
  server.tool(
    'pipeline_posts',
    actionDescription(
      'The per-persona pipeline queue. enqueue: put a payload on the start node of a pipeline. claim: take the next ready item at a node (a claimed item stays locked until its lease ends). submit: hand in the finished work as items with the claimToken from claim; one item moves the claimed item itself and N items fan out into N children on the next step. A human_approval gate is decided by the owner on the site, never by a key: claim at a gate returns 403. queue: what waits on the pipeline right now (ready and claimed totals plus the oldest ready timestamp) without claiming it. enqueue and claim take a pipeline slug and fall back to the default pipeline. A key scoped to another persona returns 403 and nothing moves. This server never generates media.',
      PIPELINE_SPECS,
    ),
    actionShape(PIPELINE_SPECS),
    titled(DESTRUCTIVE, 'Run the persona pipeline'),
    byAction(
      {
        enqueue: async (args) => {
          if (args.item !== undefined && args.text !== undefined) {
            return {
              content: [{ type: 'text', text: 'enqueue takes item or text, not both.' }],
              isError: true,
            } as const;
          }
          return withPersona(client, args, (resolved) =>
            handleLibraryCall(
              () =>
                enqueuePersonaPipelineItem(client, resolved.personaId, {
                  pipeline: resolved.pipeline,
                  item: resolved.item ?? (args.text === undefined ? undefined : { text: args.text }),
                }),
              'enqueueing pipeline item',
            ),
          );
        },
        claim: async (args) =>
          withPersona(client, args, (resolved) =>
            handleLibraryCall(() => claimPersonaPipelineItem(client, resolved.personaId, resolved.nodeId, resolved.pipeline), 'claiming pipeline item'),
          ),
        submit: async (args) => {
          if (args.items !== undefined && args.text !== undefined) {
            return {
              content: [{ type: 'text', text: 'submit takes items or text, not both.' }],
              isError: true,
            } as const;
          }
          const items = args.items ?? (args.text === undefined ? undefined : [{ text: args.text }]);
          if (items === undefined) {
            return {
              content: [{ type: 'text', text: 'submit needs items: 1-10 payloads of text, links or media.' }],
              isError: true,
            } as const;
          }
          return handleLibraryCall(() => submitPersonaPipelineItem(client, args.itemId, args.claimToken, items), 'submitting pipeline item');
        },
        queue: async (args) =>
          withPersona(client, args, (resolved) =>
            handleLibraryCall(
              async () => {
                const read = await readPersonaPipeline(client, resolved.personaId, { pipeline: resolved.pipeline });
                return { pipeline: read.pipeline, queue: read.queue, counts: read.counts };
              },
              'reading the pipeline queue',
            ),
          ),
      },
      PIPELINE_SPECS,
      'pipeline_posts',
    ),
  );
}
