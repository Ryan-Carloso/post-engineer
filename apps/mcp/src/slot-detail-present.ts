import type { ResponseOf } from './contracts/endpoint.js';
import type { getSlot as getSlotContract } from './contracts/schedule.js';

export function presentSlotDetail(detail: ResponseOf<typeof getSlotContract>) {
  const { slot, schedule, persona } = detail;
  return {
    post: {
      postId: slot.id,
      scheduleId: slot.scheduleId,
      publishAt: slot.slotAt,
      status: slot.status,
      title: slot.title,
      error: slot.error,
      publishedAt: slot.publishedAt,
      postUrl: slot.postUrl,
      publishLinks: slot.publishLinks,
      userNotices: slot.userNotices,
      providerFailures: slot.providerFailures,
      media: slot.media,
      retry: slot.retry,
      nextRetryAt: slot.nextRetryAt ?? null,
      retryNotice: slot.retryNotice ?? null,
    },
    schedule: {
      scheduleId: schedule.id,
      personaId: schedule.personaId,
      providers: schedule.providers,
      youtubeAccountIds: schedule.youtubeAccountIds,
      instagramAccountIds: schedule.instagramAccountIds,
      linkedinAccountIds: schedule.linkedinAccountIds,
      blueskyAccountIds: schedule.blueskyAccountIds,
      threadsAccountIds: schedule.threadsAccountIds,
      facebookAccountIds: schedule.facebookAccountIds,
      pinterestAccountIds: schedule.pinterestAccountIds,
      pinterestBoardId: schedule.pinterestBoardId,
      threespeakAccountIds: schedule.threespeakAccountIds,
      rumbleAccountIds: schedule.rumbleAccountIds,
      fanvueAccountIds: schedule.fanvueAccountIds,
      telegramAccountIds: schedule.telegramAccountIds,
      ghostAccountIds: schedule.ghostAccountIds,
      wordpressAccountIds: schedule.wordpressAccountIds,
      bloggerAccountIds: schedule.bloggerAccountIds,
      mastodonAccountIds: schedule.mastodonAccountIds,
      timezone: schedule.timezone,
      publishMode: schedule.publishMode,
    },
    persona: persona === null ? null : { id: persona.id, name: persona.name },
    script: detail.script,
    metrics: detail.metrics,
    dailyMetrics: detail.dailyMetrics ?? [],
    live: detail.live ?? [],
    nativeAccounts: detail.nativeAccounts ?? [],
  };
}
