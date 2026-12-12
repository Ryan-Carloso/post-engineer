import type { z } from 'zod';

import type { PostEngineerClient } from './client.js';
import { completeVideoUpload, createVideoUpload, publishUploadedVideo } from './client-publish-uploaded.js';
import { ApiError, getErrorMessage } from './errors.js';
import {
  CompleteVideoUploadSchema,
  CreateVideoUploadSchema,
  PublishUploadedVideoSchema,
} from './publish-uploaded-shape.js';
import { queuedPublishText } from './queued-publish.js';
import { sanitizeEngineError } from './tools.js';
import { handleLibraryCall, type McpToolResponse } from './tools-call.js';

export async function handleCreateVideoUpload(
  client: PostEngineerClient,
  args: z.infer<typeof CreateVideoUploadSchema>,
): Promise<McpToolResponse> {
  return handleLibraryCall(
    async () => createVideoUpload(client, CreateVideoUploadSchema.parse(args)),
    'creating video upload',
    'Signed video upload created. PUT the video bytes to signedUrl with the header Content-Type set to the declared contentType before it expires, then call publish_video (action: complete_upload)',
  );
}

export async function handleCompleteVideoUpload(
  client: PostEngineerClient,
  args: z.infer<typeof CompleteVideoUploadSchema>,
): Promise<McpToolResponse> {
  return handleLibraryCall(
    async () => completeVideoUpload(client, CompleteVideoUploadSchema.parse(args).uploadId),
    'completing video upload',
    'Video upload verified and ready to publish',
  );
}

export async function handlePublishUploadedVideo(
  client: PostEngineerClient,
  args: z.infer<typeof PublishUploadedVideoSchema>,
): Promise<McpToolResponse> {
  try {
    const input = PublishUploadedVideoSchema.parse(args);
    const result = await publishUploadedVideo(client, input);
    return { content: [{ type: 'text', text: queuedPublishText(result) }] };
  } catch (error) {
    if (error instanceof ApiError && error.code !== null) {
      return {
        content: [
          {
            type: 'text',
            text: `Error publishing uploaded video: ${JSON.stringify({
              code: error.code,
              message: sanitizeEngineError(getErrorMessage(error)),
              field: error.field,
            })}`,
          },
        ],
        isError: true,
      };
    }
    return {
      content: [{ type: 'text', text: `Error publishing uploaded video: ${getErrorMessage(error)}` }],
      isError: true,
    };
  }
}
