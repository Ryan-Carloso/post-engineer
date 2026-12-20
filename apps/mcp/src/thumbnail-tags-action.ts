import { z } from 'zod';
import type { PostEngineerClient } from './client.js';
import { parseContractResponse } from './contract-response.js';
import type { ResponseOf } from './contracts/endpoint.js';
import { setThumbnailTags as setThumbnailTagsContract, ThumbnailTagsSchema, type ThumbnailTags } from './contracts/thumbnail-tags.js';
import { handleLibraryCall, type McpToolResponse } from './tools-call.js';

export const SetThumbnailTagsShape = {
  postId: z.string().min(1, 'postId is empty: pass the id from posts (action: list)').describe('The YouTube post whose thumbnail you looked at.'),
  tags: ThumbnailTagsSchema.describe('What the thumbnail shows. expression is none only without a face; text short is 1-3 words. Owner tags are final.'),
};

export async function setThumbnailTags(
  client: PostEngineerClient,
  postId: string,
  tags: ThumbnailTags,
): Promise<ResponseOf<typeof setThumbnailTagsContract>> {
  const raw = await client.request(
    `/api/posts/${encodeURIComponent(postId)}/thumbnail-tags`,
    { method: 'PUT', headers: client.getHeaders(), body: JSON.stringify({ tags }) },
    'set thumbnail tags',
  );
  return parseContractResponse(setThumbnailTagsContract, raw);
}

export function handleSetThumbnailTags(
  client: PostEngineerClient,
  args: { postId: string; tags: ThumbnailTags },
): Promise<McpToolResponse> {
  return handleLibraryCall('schedules_write', 'set_thumbnail_tags', () => setThumbnailTags(client, args.postId, args.tags));
}
