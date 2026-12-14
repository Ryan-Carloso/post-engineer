import type { PublicAccountItem } from './contracts/accounts.js';
import type { ResponseOf } from './contracts/endpoint.js';
import type { listPersonas } from './contracts/personas.js';
import type { getPost } from './contracts/posts.js';
import type { ImageSource } from './image-content.js';

type PersonaListItem = ResponseOf<typeof listPersonas>['personas'][number];
type PostDetail = ResponseOf<typeof getPost>;

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function labelValue(value: string): string {
  return value.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 200);
}

function asRecord(value: object): Record<string, unknown> {
  return value as Record<string, unknown>;
}

function accountId(account: PublicAccountItem): string {
  const record = asRecord(account);
  return (
    text(record.channelId) ??
    text(record.igUserId) ??
    text(record.did) ??
    text(record.providerAccountId) ??
    text(record.recordId) ??
    account.provider
  );
}

function accountName(account: PublicAccountItem): string {
  const record = asRecord(account);
  return (
    text(record.channelName) ??
    text(record.username) ??
    text(record.handle) ??
    text(record.displayName) ??
    text(record.accountName) ??
    accountId(account)
  );
}

function accountImageSource(account: PublicAccountItem): ImageSource | null {
  const record = asRecord(account);
  const url = text(record.thumbnail) ?? text(record.profilePictureUrl) ?? text(record.avatar);
  if (url === null) return null;
  return {
    label: `${account.provider} "${labelValue(accountName(account))}" (${labelValue(accountId(account))}):`,
    url,
  };
}

export function accountImageSources(accounts: readonly PublicAccountItem[]): ImageSource[] {
  return accounts.flatMap((account) => {
    const source = accountImageSource(account);
    return source === null ? [] : [source];
  });
}

export function personaImageSource(persona: PersonaListItem): ImageSource | null {
  const url = text(persona.avatarUrl) ?? text(persona.photoUrl);
  if (url === null) return null;
  return { label: `persona "${labelValue(persona.name)}" (${labelValue(persona.id)}):`, url };
}

export function personaImageSources(personas: readonly PersonaListItem[], limit = 10): ImageSource[] {
  return personas.slice(0, limit).flatMap((persona) => {
    const source = personaImageSource(persona);
    return source === null ? [] : [source];
  });
}

export function postImageSources(detail: PostDetail): ImageSource[] {
  const sources: ImageSource[] = [];
  const title = text(detail.slot.title) ?? '(untitled)';
  const id = detail.slot.id;
  const thumbnail = text(detail.slot.customThumbnailUrl);
  if (thumbnail !== null) {
    sources.push({ label: `post "${labelValue(title)}" (${labelValue(id)}) thumbnail:`, url: thumbnail });
  }
  const media = detail.slot.media;
  if (media !== undefined && media !== null && media.kind === 'image') {
    const mediaUrl = text(media.url);
    if (mediaUrl !== null) {
      sources.push({ label: `post "${labelValue(title)}" (${labelValue(id)}) media:`, url: mediaUrl });
    }
  }
  return sources;
}
