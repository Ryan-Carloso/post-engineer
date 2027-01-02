import { countBlueskyGraphemes, BLUESKY_CAPTION_MAX_GRAPHEMES } from '@/lib/bluesky';
import { betaPostCredit } from '@/lib/beta-limits';
import type { SocialProvider } from '@/lib/contracts/providers';
import { FACEBOOK_TEXT_MAX_CHARS } from '@/lib/facebook';
import { HASHNODE_CONTENT_MAX_CHARS } from '@/lib/hashnode-limits';
import { mastodonTextFits, type MastodonTextLimits } from '@/lib/mastodon-text';
import { PINTEREST_DESCRIPTION_MAX_CHARS } from '@/lib/pinterest';
import { accountLimitKey, type AccountPublishLimits } from '@/lib/publisher/account-limits';
import { FANVUE_DESCRIPTION_MAX_CHARS, INSTAGRAM_CAPTION_MAX_CHARS, LINKEDIN_CAPTION_MAX_CHARS } from '@/lib/publisher/text';
import { isSelfHosted } from '@/lib/self-hosted';
import { TELEGRAM_CAPTION_MAX_LENGTH } from '@/lib/telegram';
import { THREADS_TEXT_MAX_CHARS } from '@/lib/threads';
import { TUMBLR_TEXT_MAX_CHARS } from '@/lib/tumblr';

const YOUTUBE_DESCRIPTION_MAX_BYTES = 5000;
const CREDITED_FIELDS = ['contentMarkdown', 'description', 'caption'] as const;

export interface PostCreditLimits {
  accountLimits: Readonly<Record<string, AccountPublishLimits>>;
  mastodonLimits: Readonly<Record<string, MastodonTextLimits>>;
}

type Fits = (text: string) => boolean;

function charsUpTo(max: number): Fits {
  return (text) => text.length <= max;
}

function bytesUpTo(max: number): Fits {
  return (text) => Buffer.byteLength(text, 'utf8') <= max;
}

const noLimit: Fits = () => true;

const NETWORK_FITS: Record<SocialProvider, Fits> = {
  youtube: bytesUpTo(YOUTUBE_DESCRIPTION_MAX_BYTES),
  instagram: charsUpTo(INSTAGRAM_CAPTION_MAX_CHARS),
  bluesky: (text) => countBlueskyGraphemes(text) <= BLUESKY_CAPTION_MAX_GRAPHEMES,
  linkedin: charsUpTo(LINKEDIN_CAPTION_MAX_CHARS),
  threads: bytesUpTo(THREADS_TEXT_MAX_CHARS),
  facebook: charsUpTo(FACEBOOK_TEXT_MAX_CHARS),
  pinterest: charsUpTo(PINTEREST_DESCRIPTION_MAX_CHARS),
  '3speak': noLimit,
  fanvue: charsUpTo(FANVUE_DESCRIPTION_MAX_CHARS),
  telegram: charsUpTo(TELEGRAM_CAPTION_MAX_LENGTH),
  tumblr: charsUpTo(TUMBLR_TEXT_MAX_CHARS),
  ghost: noLimit,
  wordpress: noLimit,
  blogger: noLimit,
  mastodon: noLimit,
  devto: noLimit,
  hashnode: charsUpTo(HASHNODE_CONTENT_MAX_CHARS),
};

function fitsAccount(provider: SocialProvider, accountId: string, text: string, limits: PostCreditLimits): boolean {
  if (provider === 'mastodon') {
    const mastodon = limits.mastodonLimits[accountId];
    return mastodon !== undefined && mastodonTextFits(text, mastodon);
  }
  const account = limits.accountLimits[accountLimitKey(provider, accountId)];
  return account === undefined || account.maxTextChars === null || text.length <= account.maxTextChars;
}

export function withPostCredit(
  provider: SocialProvider,
  text: string,
  accountIds: readonly string[],
  limits: PostCreditLimits,
): string {
  const credit = isSelfHosted() ? null : betaPostCredit();
  const body = text.trimEnd();
  if (credit === null || body === '' || body.endsWith(credit)) return text;
  const credited = `${body}\n\n${credit}`;
  const fits = NETWORK_FITS[provider](credited) && accountIds.every((id) => fitsAccount(provider, id, credited, limits));
  return fits ? credited : text;
}

export function creditPublishForm(
  form: FormData,
  provider: SocialProvider,
  accountIds: readonly string[],
  limits: PostCreditLimits,
): void {
  for (const field of CREDITED_FIELDS) {
    const value = form.get(field);
    if (typeof value !== 'string' || value.trim() === '') continue;
    form.set(field, withPostCredit(provider, value, accountIds, limits));
    return;
  }
}
