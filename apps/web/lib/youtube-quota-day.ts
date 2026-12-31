const PACIFIC_CLOCK = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Los_Angeles',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const HOUR_MS = 3_600_000;

export const YOUTUBE_QUOTA_WINDOW_MS = 48 * HOUR_MS;

export function youtubeQuotaDay(now: Date): string {
  return PACIFIC_CLOCK.format(now);
}

export function nextYoutubeQuotaDay(now: Date): Date {
  const today = youtubeQuotaDay(now);
  const nextHour = Math.floor(now.getTime() / HOUR_MS) * HOUR_MS + HOUR_MS;
  for (let hours = 0; hours < 25; hours += 1) {
    const candidate = new Date(nextHour + hours * HOUR_MS);
    if (youtubeQuotaDay(candidate) !== today) return candidate;
  }
  throw new Error('The YouTube quota day has no end.');
}
