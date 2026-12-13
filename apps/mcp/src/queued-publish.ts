import type { QueuedPublishResult } from './client-types.js';

export function queuedPublishText(result: QueuedPublishResult): string {
  return (
    `Queued for ${result.provider}: postId ${result.slot.id} is due now (status ${result.slot.status}). ` +
    `It publishes in the background, so nothing is live yet: poll posts (action: get, postId: ${result.slot.id}) until its status is published or failed, and read the per-account results and links there.\n` +
    JSON.stringify(result)
  );
}
