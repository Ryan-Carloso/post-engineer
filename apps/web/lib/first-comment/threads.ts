import { ThreadsError } from '@/lib/errors';
import { readThreadsContainer } from '@/lib/threads';
import { commentRequest, FirstCommentError, formBody, requireId } from './http';

const THREADS_GRAPH = 'https://graph.threads.com/v1.0';
const CONTAINER_NOT_VISIBLE_SUBCODE = 4279009;
const CONTAINER_POLL_MAX_ATTEMPTS = 6;
const CONTAINER_POLL_INTERVAL_MS = 5_000;
const PUBLISH_MAX_ATTEMPTS = 4;
const PUBLISH_RETRY_INTERVAL_MS = 5_000;

type Sleep = (ms: number) => Promise<void>;

const realSleep: Sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function asFirstCommentError(error: unknown): unknown {
  if (error instanceof ThreadsError) {
    return new FirstCommentError(error.message.replace('THREADS_CONTAINER_FAILED', 'THREADS_REPLY_FAILED'), error.statusCode, {
      providerCode: error.providerCode,
      reason: error.providerSubcode === undefined ? undefined : String(error.providerSubcode),
    });
  }
  return error;
}

async function waitForReplyContainer(
  creationId: string,
  accessToken: string,
  sleep: Sleep,
  signal?: AbortSignal,
): Promise<void> {
  for (let attempt = 0; attempt < CONTAINER_POLL_MAX_ATTEMPTS; attempt += 1) {
    signal?.throwIfAborted();
    try {
      if ((await readThreadsContainer(creationId, accessToken, signal)) === 'ready') return;
    } catch (error) {
      if (!(error instanceof ThreadsError) || error.providerSubcode !== CONTAINER_NOT_VISIBLE_SUBCODE) {
        throw asFirstCommentError(error);
      }
    }
    if (attempt < CONTAINER_POLL_MAX_ATTEMPTS - 1) await sleep(CONTAINER_POLL_INTERVAL_MS);
  }
  throw new FirstCommentError('THREADS_REPLY_FAILED: reply container did not finish processing', 504);
}

async function publishReplyContainer(
  graphUser: string,
  creationId: string,
  accessToken: string,
  sleep: Sleep,
  signal?: AbortSignal,
): Promise<string> {
  for (let attempt = 0; attempt < PUBLISH_MAX_ATTEMPTS; attempt += 1) {
    signal?.throwIfAborted();
    try {
      const published = await commentRequest(
        'THREADS_REPLY_FAILED',
        `${graphUser}/threads_publish`,
        formBody({ creation_id: creationId, access_token: accessToken }),
        signal,
      );
      return requireId('THREADS_REPLY_FAILED', published);
    } catch (error) {
      const notVisible = error instanceof FirstCommentError && error.reason === String(CONTAINER_NOT_VISIBLE_SUBCODE);
      if (!notVisible || attempt === PUBLISH_MAX_ATTEMPTS - 1) throw error;
      await sleep(PUBLISH_RETRY_INTERVAL_MS);
    }
  }
  throw new FirstCommentError('THREADS_REPLY_FAILED: reply container did not become visible', 504);
}

export async function postThreadsFirstComment(input: {
  accessToken: string;
  userId: string;
  postId: string;
  text: string;
  signal?: AbortSignal;
  sleep?: Sleep;
}): Promise<string> {
  const sleep = input.sleep ?? realSleep;
  const graphUser = `${THREADS_GRAPH}/${encodeURIComponent(input.userId)}`;
  const container = await commentRequest(
    'THREADS_REPLY_FAILED',
    `${graphUser}/threads`,
    formBody({
      media_type: 'TEXT',
      text: input.text,
      reply_to_id: input.postId,
      access_token: input.accessToken,
    }),
    input.signal,
  );
  const creationId = requireId('THREADS_REPLY_FAILED', container);
  await waitForReplyContainer(creationId, input.accessToken, sleep, input.signal);
  return publishReplyContainer(graphUser, creationId, input.accessToken, sleep, input.signal);
}
