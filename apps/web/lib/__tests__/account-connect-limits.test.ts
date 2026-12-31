import { describe, expect, it } from 'vitest';

import {
  CreatePinterestBoardBodySchema,
  DevtoConnectBodySchema,
  GhostConnectBodySchema,
  HashnodeConnectBodySchema,
  HashnodePublicationsBodySchema,
  MastodonStartConnectBodySchema,
  SetPinterestDefaultBoardBodySchema,
  WordpressConnectBodySchema,
} from '@/lib/contracts/accounts';

const at = (length: number): string => 'a'.repeat(length);

// Pins the maximum each connect field accepts (#1419): a value at the limit
// is accepted, one character above it is refused as a validation error at entry.
describe('account connect field lengths (#1419)', () => {
  it('caps Ghost URL at 2048 and API key at 512', () => {
    expect(GhostConnectBodySchema.safeParse({ adminApiUrl: at(2048), adminApiKey: at(512) }).success).toBe(true);
    expect(GhostConnectBodySchema.safeParse({ adminApiUrl: at(2049), adminApiKey: 'k' }).success).toBe(false);
    expect(GhostConnectBodySchema.safeParse({ adminApiUrl: 'https://example.com', adminApiKey: at(513) }).success).toBe(false);
  });

  it('caps WordPress URL at 2048, username at 200 and application password at 512', () => {
    const ok = { siteUrl: at(2048), username: at(200), applicationPassword: at(512) };
    expect(WordpressConnectBodySchema.safeParse(ok).success).toBe(true);
    expect(WordpressConnectBodySchema.safeParse({ ...ok, siteUrl: at(2049) }).success).toBe(false);
    expect(WordpressConnectBodySchema.safeParse({ ...ok, username: at(201) }).success).toBe(false);
    expect(WordpressConnectBodySchema.safeParse({ ...ok, applicationPassword: at(513) }).success).toBe(false);
  });

  it('caps Hashnode tokens at 512, publication id at 200 and host at 253', () => {
    expect(HashnodePublicationsBodySchema.safeParse({ pat: at(512) }).success).toBe(true);
    expect(HashnodePublicationsBodySchema.safeParse({ pat: at(513) }).success).toBe(false);

    expect(HashnodeConnectBodySchema.safeParse({ pat: at(512), publication: at(512) }).success).toBe(true);
    expect(HashnodeConnectBodySchema.safeParse({ pat: at(513) }).success).toBe(false);
    expect(HashnodeConnectBodySchema.safeParse({ pat: 'p', publication: at(513) }).success).toBe(false);
    expect(HashnodeConnectBodySchema.safeParse({ pat: 'p', publicationId: at(200) }).success).toBe(true);
    expect(HashnodeConnectBodySchema.safeParse({ pat: 'p', publicationId: at(201) }).success).toBe(false);
    expect(HashnodeConnectBodySchema.safeParse({ pat: 'p', publicationHost: at(253) }).success).toBe(true);
    expect(HashnodeConnectBodySchema.safeParse({ pat: 'p', publicationHost: at(254) }).success).toBe(false);
  });

  it('caps the Dev.to API key at 512', () => {
    expect(DevtoConnectBodySchema.safeParse({ apiKey: at(512) }).success).toBe(true);
    expect(DevtoConnectBodySchema.safeParse({ apiKey: at(513) }).success).toBe(false);
  });

  it('caps the Mastodon instance host at the 253-character DNS maximum', () => {
    expect(MastodonStartConnectBodySchema.safeParse({ instance: at(253) }).success).toBe(true);
    expect(MastodonStartConnectBodySchema.safeParse({ instance: at(254) }).success).toBe(false);
  });

  it('caps Pinterest account and board ids at 200 and keeps the board name at 100', () => {
    expect(SetPinterestDefaultBoardBodySchema.safeParse({ accountId: at(200), boardId: at(200) }).success).toBe(true);
    expect(SetPinterestDefaultBoardBodySchema.safeParse({ accountId: at(201), boardId: 'b' }).success).toBe(false);
    expect(SetPinterestDefaultBoardBodySchema.safeParse({ accountId: 'a', boardId: at(201) }).success).toBe(false);

    expect(CreatePinterestBoardBodySchema.safeParse({ accountId: at(200), name: at(100) }).success).toBe(true);
    expect(CreatePinterestBoardBodySchema.safeParse({ accountId: at(201), name: 'n' }).success).toBe(false);
    expect(CreatePinterestBoardBodySchema.safeParse({ accountId: 'a', name: at(101) }).success).toBe(false);
  });

  it('still refuses blank values', () => {
    expect(GhostConnectBodySchema.safeParse({ adminApiUrl: '', adminApiKey: 'k' }).success).toBe(false);
    expect(WordpressConnectBodySchema.safeParse({ siteUrl: 'https://example.com', username: '   ', applicationPassword: 'p' }).success).toBe(false);
    expect(MastodonStartConnectBodySchema.safeParse({ instance: ' ' }).success).toBe(false);
  });
});
