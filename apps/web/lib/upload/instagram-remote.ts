import 'server-only';

import { InstagramApiError } from '@/lib/errors';
import { InstagramService } from '@/lib/instagram';
import {
  createInstagramContainer,
  publishInstagramContainer,
  readInstagramContainer,
  throwInstagramApiError,
  type InstagramPublishResult,
} from '@/lib/instagram-container';
import { remoteCallFor, runRemoteSteps, type PublishCall } from '@/lib/upload/remote-work';

export interface InstagramAccountPublish {
  igUserId: string;
  accessToken: string;
  caption: string;
  mediaUrl: string;
  isVideo: boolean;
  aiLabel: boolean;
}

async function guarded<T>(context: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof InstagramApiError) throw error;
    throwInstagramApiError(error, context);
  }
}

export async function publishInstagramAccount(
  call: PublishCall | undefined,
  input: InstagramAccountPublish,
): Promise<InstagramPublishResult | null> {
  if (call === undefined) {
    const instagram = new InstagramService();
    return instagram.publishMedia(input.igUserId, input.accessToken, input.caption, input.mediaUrl, input.isVideo, input.aiLabel);
  }
  const apiVersion = InstagramService.getApiVersion();
  const { igUserId, accessToken } = input;
  const signal = call.signal;
  return runRemoteSteps(remoteCallFor(call, igUserId), {
    label: 'Instagram container',
    create: () => guarded('createContainer', () => createInstagramContainer({ ...input, apiVersion, signal })),
    check: async (id) => {
      const state = await guarded('readContainer', () => readInstagramContainer(apiVersion, id, accessToken, signal));
      return state === 'ready' ? { state, data: null } : { state };
    },
    finish: (id) => guarded('publishContainer', () => publishInstagramContainer(apiVersion, igUserId, accessToken, id, signal)),
    recovered: () => null,
  });
}
