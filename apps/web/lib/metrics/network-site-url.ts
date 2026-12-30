import type { SocialProvider } from '@/lib/providers/registry';
import { resolvePublishLinks } from '@/lib/publish-links';
import type { LivePost } from './live-counts';

const BLOGGER_DASHBOARD = 'https://www.blogger.com/';

export function networkSiteUrls(newestFirst: readonly LivePost[]): Map<SocialProvider, string> {
  const urls = new Map<SocialProvider, string>([['blogger', BLOGGER_DASHBOARD]]);
  for (const post of newestFirst) {
    for (const link of resolvePublishLinks(post.outcomes)) {
      if (!urls.has(link.provider)) urls.set(link.provider, link.url);
    }
  }
  return urls;
}
