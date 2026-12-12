import { fanvueReply } from './fanvue';
import { graphReply } from './graph';
import type { FakeState } from './state';
import type { FakeCallNetwork, FakeReply, FakeRequest } from './types';
import { youtubeReply } from './youtube';

export const UNKNOWN_NETWORK: FakeCallNetwork = 'unknown';

export function networkOfPath(path: string): FakeCallNetwork {
  if (path.startsWith('/youtube/v3/')) return 'youtube';
  if (path.startsWith('/upload/youtube/v3/')) return 'youtube';
  if (path.startsWith('/graph/') || path.startsWith('/graph-video/')) return 'facebook';
  if (path.startsWith('/fanvue/')) return 'fanvue';
  return UNKNOWN_NETWORK;
}

export function fakeNetworkReply(state: FakeState, request: FakeRequest): FakeReply {
  const network = networkOfPath(request.path);
  if (network === 'youtube') return youtubeReply(state, request);
  if (network === 'facebook') return graphReply(state, request);
  if (network === 'fanvue') return fanvueReply(state, request);
  return { status: 404, body: { error: { message: `the fake network has no ${request.method} ${request.path}` } } };
}
