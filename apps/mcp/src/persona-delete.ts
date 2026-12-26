import { createHash } from 'node:crypto';
import type { PostEngineerClient } from './client.js';
import { apiErrorBody, ApiError } from './errors.js';
import { handleDeletePersona, handleLibraryCall } from './tools.js';
import type { ResponseOf } from './contracts/endpoint.js';
import { getPersonaDeletePreview as getPersonaDeletePreviewContract } from './contracts/personas.js';
import type { McpToolResponse } from './tools-call.js';
import { jsonText } from './tools-call.js';

type DeletePreview = ResponseOf<typeof getPersonaDeletePreviewContract>;

function digest(personaId: string, preview: DeletePreview): string {
  const stable = { personaId, counts: preview.counts };
  return createHash('sha256').update(JSON.stringify(stable)).digest('hex').slice(0, 16);
}

function previewText(preview: DeletePreview, confirmToken: string, note: string): string {
  const counts = preview.counts;
  const summary =
    `Deleting persona "${preview.persona.name}" would remove ` +
    `${counts.schedules} schedule(s), ${counts.upcomingSlots} upcoming slot(s), ` +
    `${counts.publishedSlots} published slot(s) and ${counts.failedSlots} failed slot(s). Their stored videos and images are deleted too, unless another post uses them.`;
  return `${note}\n${summary}\n${jsonText(preview)}\nNothing was deleted. To delete, call personas_write with action "delete", the same persona and confirmToken "${confirmToken}".`;
}

export async function handlePersonaDelete(
  client: PostEngineerClient,
  args: { personaId: string; confirmToken?: string },
): Promise<McpToolResponse> {
  let preview: DeletePreview;
  try {
    preview = await client.getPersonaDeletePreview(args.personaId);
  } catch (error) {
    if (error instanceof ApiError && error.code !== null) {
      const body = JSON.stringify(apiErrorBody(error, 'personas_write', 'delete'));
      return { content: [{ type: 'text', text: `Error in personas_write · delete: ${body}` }], isError: true };
    }
    return handleLibraryCall('personas_write', 'delete', async () => { throw error; });
  }
  const token = digest(args.personaId, preview);
  if (args.confirmToken === undefined) {
    return { content: [{ type: 'text', text: previewText(preview, token, 'Preview only — confirmation needed.') }] };
  }
  if (args.confirmToken !== token) {
    return {
      content: [{ type: 'text', text: previewText(preview, token, 'The confirmToken does not match the persona as it is now (it changed since the preview, or the token is wrong).') }],
      isError: true,
    };
  }
  return handleDeletePersona(client, { personaId: args.personaId });
}
