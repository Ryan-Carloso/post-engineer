import { EMBED_PROVIDERS, type EmbedProvider } from '@/lib/contracts/providers';
import type { PublishLink } from '@/lib/publish-links';

export interface PublishEmbed {
  provider: EmbedProvider;
  postUrl: string;
  embedUrl: string;
}

type EmbedResolver = (postUrl: string) => string | null;

function httpsUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

function hostIn(url: URL, hosts: readonly string[]): boolean {
  return hosts.includes(url.hostname.toLowerCase());
}

function hostEndsWith(url: URL, domain: string): boolean {
  const host = url.hostname.toLowerCase();
  return host === domain || host.endsWith(`.${domain}`);
}

const YOUTUBE_HOSTS = ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be'];
const YOUTUBE_ID = /^[A-Za-z0-9_-]{6,20}$/;

function youtubeVideoId(url: URL): string | null {
  if (url.hostname.toLowerCase() === 'youtu.be') {
    return url.pathname.split('/').filter((part) => part !== '')[0] ?? null;
  }
  if (url.pathname === '/watch') return url.searchParams.get('v');
  const match = /^\/(?:shorts|embed|live)\/([^/?#]+)/.exec(url.pathname);
  return match === null ? null : match[1];
}

function youtubeEmbed(postUrl: string): string | null {
  const url = httpsUrl(postUrl);
  if (url === null || !hostIn(url, YOUTUBE_HOSTS)) return null;
  const id = youtubeVideoId(url);
  return id !== null && YOUTUBE_ID.test(id) ? `https://www.youtube.com/embed/${id}` : null;
}

const INSTAGRAM_HOSTS = ['instagram.com', 'www.instagram.com'];
const INSTAGRAM_PATH = /^\/(p|reel|reels|tv)\/([A-Za-z0-9_-]+)\/?$/;

function instagramEmbed(postUrl: string): string | null {
  const url = httpsUrl(postUrl);
  if (url === null || !hostIn(url, INSTAGRAM_HOSTS)) return null;
  const match = INSTAGRAM_PATH.exec(url.pathname);
  if (match === null) return null;
  const kind = match[1] === 'reels' ? 'reel' : match[1];
  return `https://www.instagram.com/${kind}/${match[2]}/embed/`;
}

const FACEBOOK_HOSTS = ['facebook.com', 'www.facebook.com', 'm.facebook.com', 'web.facebook.com'];

function facebookEmbed(postUrl: string): string | null {
  const url = httpsUrl(postUrl);
  if (url === null || !hostIn(url, FACEBOOK_HOSTS)) return null;
  if (url.pathname === '/') return null;
  return `https://www.facebook.com/plugins/post.php?href=${encodeURIComponent(url.href)}&show_text=false&width=734`;
}

const THREADS_HOSTS = ['threads.net', 'www.threads.net', 'threads.com', 'www.threads.com'];
const THREADS_PATH = /^\/@[^/]+\/post\/[A-Za-z0-9_-]+$/;

function threadsEmbed(postUrl: string): string | null {
  const url = httpsUrl(postUrl);
  if (url === null || !hostIn(url, THREADS_HOSTS)) return null;
  const path = url.pathname.replace(/\/$/, '');
  if (!THREADS_PATH.test(path)) return null;
  return `https://www.threads.net${path}/embed`;
}

const TELEGRAM_HOSTS = ['t.me', 'telegram.me'];
const TELEGRAM_PATH = /^\/[A-Za-z0-9_]+\/\d+$/;

function telegramEmbed(postUrl: string): string | null {
  const url = httpsUrl(postUrl);
  if (url === null || !hostIn(url, TELEGRAM_HOSTS)) return null;
  const path = url.pathname.replace(/\/$/, '');
  if (!TELEGRAM_PATH.test(path)) return null;
  return `https://t.me${path}?embed=1&discussion=0`;
}

const RUMBLE_HOSTS = ['rumble.com', 'www.rumble.com'];
const RUMBLE_PATH = /^\/v([0-9a-z]+)-/;

function rumbleEmbed(postUrl: string): string | null {
  const url = httpsUrl(postUrl);
  if (url === null || !hostIn(url, RUMBLE_HOSTS)) return null;
  const match = RUMBLE_PATH.exec(url.pathname);
  return match === null ? null : `https://rumble.com/embed/v${match[1]}/`;
}

const THREESPEAK_HOSTS = ['3speak.tv', 'www.3speak.tv'];
const THREESPEAK_VIDEO = /^[A-Za-z0-9-]+\/[A-Za-z0-9-]+$/;

function threespeakEmbed(postUrl: string): string | null {
  const url = httpsUrl(postUrl);
  if (url === null || !hostIn(url, THREESPEAK_HOSTS) || url.pathname !== '/watch') return null;
  const video = url.searchParams.get('v');
  if (video === null || !THREESPEAK_VIDEO.test(video)) return null;
  return `https://3speak.tv/embed?v=${video}`;
}

const PINTEREST_PATH = /^\/pin\/(\d+)\/?$/;

function pinterestEmbed(postUrl: string): string | null {
  const url = httpsUrl(postUrl);
  if (url === null || !hostEndsWith(url, 'pinterest.com')) return null;
  const match = PINTEREST_PATH.exec(url.pathname);
  return match === null ? null : `https://assets.pinterest.com/ext/embed.html?id=${match[1]}`;
}

const LINKEDIN_HOSTS = ['linkedin.com', 'www.linkedin.com'];
const LINKEDIN_PATH = /^\/feed\/update\/(urn:li:[A-Za-z]+:\d+)\/?$/;

function linkedinEmbed(postUrl: string): string | null {
  const url = httpsUrl(postUrl);
  if (url === null || !hostIn(url, LINKEDIN_HOSTS)) return null;
  const match = LINKEDIN_PATH.exec(url.pathname);
  return match === null ? null : `https://www.linkedin.com/embed/feed/update/${match[1]}`;
}

const EMBED_RESOLVERS: Record<EmbedProvider, EmbedResolver> = {
  youtube: youtubeEmbed,
  instagram: instagramEmbed,
  facebook: facebookEmbed,
  threads: threadsEmbed,
  telegram: telegramEmbed,
  rumble: rumbleEmbed,
  '3speak': threespeakEmbed,
  pinterest: pinterestEmbed,
  linkedin: linkedinEmbed,
};

const EMBED_FRAME_ORIGIN: Record<EmbedProvider, string> = {
  youtube: 'https://www.youtube.com',
  instagram: 'https://www.instagram.com',
  facebook: 'https://www.facebook.com',
  threads: 'https://www.threads.net',
  telegram: 'https://t.me',
  rumble: 'https://rumble.com',
  '3speak': 'https://3speak.tv',
  pinterest: 'https://assets.pinterest.com',
  linkedin: 'https://www.linkedin.com',
};

export const EMBED_FRAME_ORIGINS: readonly string[] = EMBED_PROVIDERS.map((provider) => EMBED_FRAME_ORIGIN[provider]);

export function resolvePublishEmbed(links: readonly PublishLink[]): PublishEmbed | null {
  for (const provider of EMBED_PROVIDERS) {
    const link = links.find((candidate) => candidate.provider === provider);
    if (link === undefined) continue;
    const embedUrl = EMBED_RESOLVERS[provider](link.url);
    if (embedUrl !== null) return { provider, postUrl: link.url, embedUrl };
  }
  return null;
}
