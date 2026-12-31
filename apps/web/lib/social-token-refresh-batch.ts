import type { TokenRefreshCandidate } from '@/lib/social-token-refresh';

const USER_SHARE = 10;

function splitByUserShare(candidates: TokenRefreshCandidate[]) {
  const taken = new Map<string, number>();
  const within: TokenRefreshCandidate[] = [];
  const beyond: TokenRefreshCandidate[] = [];
  for (const candidate of candidates) {
    const count = (taken.get(candidate.userId) ?? 0) + 1;
    taken.set(candidate.userId, count);
    (count <= USER_SHARE ? within : beyond).push(candidate);
  }
  const fullUsers = [...taken].filter(([, count]) => count >= USER_SHARE).map(([userId]) => userId);
  return { within, beyond, fullUsers };
}

export async function listAcrossUsers(
  limit: number,
  list: (skipUserIds: string[]) => Promise<TokenRefreshCandidate[]>,
): Promise<TokenRefreshCandidate[]> {
  const found = new Map<string, TokenRefreshCandidate>();
  let skipped: string[] = [];
  for (;;) {
    const page = await list(skipped);
    for (const candidate of page) found.set(candidate.id, candidate);
    const candidates = [...found.values()];
    const { within, fullUsers } = splitByUserShare(candidates);
    if (page.length < limit || within.length >= limit || fullUsers.length === skipped.length) return candidates;
    skipped = fullUsers;
  }
}

export function pickFairBatch(sorted: TokenRefreshCandidate[], limit: number): TokenRefreshCandidate[] {
  const { within, beyond } = splitByUserShare(sorted);
  return [...within, ...beyond].slice(0, limit);
}
