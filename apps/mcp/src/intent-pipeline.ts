import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { PostEngineerClient } from './client.js';
import { PERSONA_REF, withOptionalPersona, withPersona } from './refs.js';
import { DESTRUCTIVE, READ_ONLY } from './tool-annotations.js';
import { handleLibraryCall } from './tools-call.js';

const PIPELINE_STATUSES = [
  'prompt',
  'prompt_failed',
  'script_awaiting_approval',
  'video_generating',
  'video_awaiting_approval',
  'scheduled',
  'rejected',
] as const;

const CreateShape = {
  persona: PERSONA_REF,
  title: z.string().trim().min(1).max(200).describe('Title of the pipeline post.'),
};

const UpdateShape = {
  postId: z.string().uuid().describe('Pipeline post id from create_pipeline_post or list_pipeline_posts.'),
  status: z.enum(PIPELINE_STATUSES).describe('Next pipeline status. The post stays put when the key lacks the scope for this persona.'),
  script: z.string().trim().min(1).max(20000).optional().describe('Script text. Required when moving to script_awaiting_approval.'),
  error: z.string().trim().min(1).max(1000).optional().describe('Failure message. Required when moving to prompt_failed.'),
  reason: z.string().trim().min(1).max(1000).optional().describe('Why the owner rejected the post. Owners only.'),
  uploadId: z.string().min(1).optional().describe('Completed upload id. Required when moving to video_awaiting_approval.'),
  publishAt: z.string().datetime().optional().describe('When the existing scheduler should publish. Used when moving to scheduled.'),
  publishNow: z.boolean().optional().describe('Publish as soon as the scheduler runs. Requires the publish scope.'),
};

const ListShape = {
  persona: PERSONA_REF.optional().describe('Only posts of this persona. Omit to list every persona this key can access.'),
};

export function registerPipelineTools(server: McpServer, client: PostEngineerClient): void {
  server.tool(
    'create_pipeline_post',
    'Create a pipeline post in the prompt stage for a persona this key can access. The server stores the post; it does not generate a script or a video. Requires scripts:create on that persona, otherwise 403 and nothing is created.',
    CreateShape,
    DESTRUCTIVE,
    async (args) => withPersona(client, args, (resolved) => handleLibraryCall(
      () => client.createPipelinePost({ personaId: resolved.personaId, title: resolved.title }),
      'creating pipeline post',
    )),
  );

  server.tool(
    'update_pipeline_status',
    'Move a pipeline post to the next stage and attach the script, the error, or a completed upload. Approve and schedule need those scopes on the post persona; a missing scope returns 403 and the post stays where it is. Reject is owner-only. The server never generates media. Moving to scheduled marks the post ready for the existing publisher.',
    UpdateShape,
    DESTRUCTIVE,
    async (args) => handleLibraryCall(
      () => client.updatePipelineStatus(args.postId, {
        status: args.status,
        script: args.script,
        error: args.error,
        reason: args.reason,
        uploadId: args.uploadId,
        publishAt: args.publishAt,
        publishNow: args.publishNow,
      }),
      'updating pipeline status',
    ),
  );

  server.tool(
    'list_pipeline_posts',
    'List pipeline posts for the personas this key can access. Each post includes its stage, script, error, persona and the key that created it.',
    ListShape,
    READ_ONLY,
    async (args) => withOptionalPersona(client, args, (resolved) => handleLibraryCall(async () => {
      const listed = await client.listPipelinePosts();
      if (resolved.personaId === undefined || typeof listed !== 'object' || listed === null || !('posts' in listed)) return listed;
      const record = listed as { posts?: unknown };
      const posts = Array.isArray(record.posts)
        ? record.posts.filter((post) => typeof post === 'object' && post !== null && (post as { personaId?: unknown }).personaId === resolved.personaId)
        : record.posts;
      return { ...record, posts };
    }, 'listing pipeline posts')),
  );
}
