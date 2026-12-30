import { withCallSignal } from '@/lib/call-signal';
import { normalizeHiveUsername, readJsonBody, THREESPEAK_REQUEST_TIMEOUT_MS } from '@/lib/threespeak-embed';
import { ThreespeakError } from '@/lib/threespeak-error';

const THREESPEAK_PLAYER_ORIGIN = 'https://play.3speak.tv';

export async function fetchThreespeakVideoInfo(owner: string, permlink: string): Promise<Record<string, unknown>> {
  const url = new URL('/api/embed', THREESPEAK_PLAYER_ORIGIN);
  url.searchParams.set('v', `${normalizeHiveUsername(owner)}/${permlink}`);
  url.searchParams.set('info', 'true');
  const response = await fetch(url, { signal: withCallSignal(undefined, THREESPEAK_REQUEST_TIMEOUT_MS) });
  if (!response.ok) {
    throw new ThreespeakError('unknown', '3Speak did not return the video views.', {
      status: response.status,
      detail: `3Speak video info (HTTP ${response.status})`,
    });
  }
  return readJsonBody(response);
}
