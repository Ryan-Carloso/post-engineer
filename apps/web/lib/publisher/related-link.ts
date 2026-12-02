import { loadOutcomes } from '@/lib/publisher/types';

export const RELATED_LINK_RESERVE = 100;

export function youtubeLinkOf(rawOutcomes: unknown): string | null {
  const outcome = loadOutcomes(rawOutcomes).find(
    (item) => item.provider === 'youtube' && item.status === 'published' && item.videoUrl !== undefined && item.videoUrl !== '',
  );
  return outcome?.videoUrl ?? null;
}

export function withRelatedLink(text: string | null, link: string): string {
  return text === null || text === '' ? link : `${text}\n\n${link}`;
}
