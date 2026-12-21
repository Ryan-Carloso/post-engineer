import { describe, expect, it } from 'vitest';
import { DisconnectAccountSchema } from '../account-shapes.js';
import { ConnectAccountSchema } from '../connect-account.js';
import { ListPinterestBoardsSchema } from '../tools-pinterest.js';
import { SetPersonaPublishingAccountsSchema } from '../tools-publishing-accounts.js';
import {
  BlueskyConnectBodySchema,
  parseDisconnectAccountQuery,
  parseListPinterestBoardsQuery,
  parsePersonaPublishingAccountsQuery,
  RumbleConnectBodySchema,
  SetPersonaPublishingAccountsBodySchema,
  TelegramConnectBodySchema,
  ThreespeakConnectBodySchema,
  WordpressConnectBodySchema,
} from '../contracts/accounts.js';
import { GetPersonaPublishingAccountsSchema } from '../tools-publishing-accounts.js';

const ALL_PROVIDERS = ['youtube', 'instagram', 'linkedin', 'bluesky', 'threads', 'facebook', 'pinterest', 'fanvue', '3speak', 'rumble', 'telegram', 'tumblr', 'wordpress'] as const;

describe('accounts tool-contract equivalence', () => {
  it('disconnect accepts every provider on both sides', () => {
    for (const provider of ALL_PROVIDERS) {
      expect(DisconnectAccountSchema.safeParse({ provider, providerAccountId: 'acc-1' }).success).toBe(true);
      const parsed = parseDisconnectAccountQuery(new URLSearchParams({ provider, providerAccountId: 'acc-1' }));
      expect(parsed.ok).toBe(true);
    }
  });

  it('disconnect rejects an unknown provider on both sides', () => {
    expect(DisconnectAccountSchema.safeParse({ provider: 'myspace', providerAccountId: 'acc-1' }).success).toBe(false);
    const parsed = parseDisconnectAccountQuery(new URLSearchParams({ provider: 'myspace', providerAccountId: 'acc-1' }));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.error).toBe('Unknown provider.');
      expect(parsed.code).toBe('INVALID_PROVIDER');
    }
  });

  it('disconnect rejects a missing or empty account id on both sides', () => {
    expect(DisconnectAccountSchema.safeParse({ provider: 'youtube', providerAccountId: '' }).success).toBe(false);
    const missing = parseDisconnectAccountQuery(new URLSearchParams({ provider: 'youtube' }));
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.error).toBe('provider and providerAccountId are required.');
      expect(missing.code).toBe('INVALID_PARAMS');
    }
    const empty = parseDisconnectAccountQuery(new URLSearchParams({ provider: 'youtube', providerAccountId: '' }));
    expect(empty.ok).toBe(false);
  });

  it('connect carries no credential fields on the tool side', () => {
    const direct: Array<{ provider: string; extra: Record<string, string> }> = [
      { provider: 'bluesky', extra: { handle: 'user.bsky.social', appPassword: 'secret' } },
      { provider: '3speak', extra: { username: 'alice', postingKey: '5Kkey' } },
      { provider: 'rumble', extra: { channelId: 'chan-1', accessToken: 'a'.repeat(40) } },
      { provider: 'telegram', extra: { botToken: '123:abc', chatId: '-1001', chatType: 'channel' } },
      { provider: 'wordpress', extra: { siteUrl: 'https://example.com', username: 'alice', applicationPassword: 'abcd efgh' } },
    ];
    for (const { provider, extra } of direct) {
      expect(ConnectAccountSchema.parse({ provider, ...extra })).toEqual({ provider });
    }
  });

  it('connect contracts still validate the direct-provider credential bodies', () => {
    expect(BlueskyConnectBodySchema.safeParse({ handle: '   ', appPassword: 'x' }).success).toBe(false);
    expect(BlueskyConnectBodySchema.safeParse({ handle: 'user.bsky.social', appPassword: 'secret' }).success).toBe(true);
    expect(ThreespeakConnectBodySchema.safeParse({ username: 'alice', postingKey: '5Kkey' }).success).toBe(true);
    expect(RumbleConnectBodySchema.safeParse({ channelId: 'chan-1', accessToken: 'a'.repeat(40) }).success).toBe(true);
    expect(TelegramConnectBodySchema.safeParse({ botToken: '123:abc', chatId: '-1001', chatType: 'channel' }).success).toBe(true);
    expect(WordpressConnectBodySchema.safeParse({ siteUrl: ' https://example.com ', username: 'alice', applicationPassword: 'abcd efgh' }).success).toBe(true);
    for (const invalid of [
      { siteUrl: '   ', username: 'alice', applicationPassword: 'abcd efgh' },
      { siteUrl: 'https://example.com', username: '  ', applicationPassword: 'abcd efgh' },
      { siteUrl: 'https://example.com', username: 'alice', applicationPassword: '   ' },
    ]) {
      expect(WordpressConnectBodySchema.safeParse(invalid).success).toBe(false);
    }
  });

  it('pinterest boards rejects a blank account id on both sides and trims a valid one', () => {
    expect(ListPinterestBoardsSchema.safeParse({ accountId: '' }).success).toBe(false);
    expect(ListPinterestBoardsSchema.safeParse({ accountId: '   ' }).success).toBe(false);
    expect(ListPinterestBoardsSchema.safeParse({ accountId: 'user-9' }).success).toBe(true);
    expect(parseListPinterestBoardsQuery(new URLSearchParams({ accountId: '' })).ok).toBe(false);
    expect(parseListPinterestBoardsQuery(new URLSearchParams({ accountId: '   ' })).ok).toBe(false);
    const parsed = parseListPinterestBoardsQuery(new URLSearchParams({ accountId: '  user-9 ' }));
    expect(parsed).toEqual({ ok: true, accountId: 'user-9' });
  });

  it('publishing-accounts set agrees on the accounts map shape', () => {
    const valid = { accounts: { youtube: ['UC-1'], bluesky: [] } };
    expect(SetPersonaPublishingAccountsSchema.safeParse({ personaId: 'p-1', ...valid }).success).toBe(true);
    expect(SetPersonaPublishingAccountsBodySchema.safeParse(valid).success).toBe(true);
    const blankId = { accounts: { youtube: [''] } };
    expect(SetPersonaPublishingAccountsSchema.safeParse({ personaId: 'p-1', ...blankId }).success).toBe(false);
    expect(SetPersonaPublishingAccountsBodySchema.safeParse(blankId).success).toBe(false);
    const notArray = { accounts: { youtube: 'UC-1' } };
    expect(SetPersonaPublishingAccountsSchema.safeParse({ personaId: 'p-1', ...notArray }).success).toBe(false);
    expect(SetPersonaPublishingAccountsBodySchema.safeParse(notArray).success).toBe(false);
    const unknownProvider = { accounts: { myspace: ['id-1'] } };
    expect(SetPersonaPublishingAccountsSchema.safeParse({ personaId: 'p-1', ...unknownProvider }).success).toBe(true);
    expect(SetPersonaPublishingAccountsBodySchema.safeParse(unknownProvider).success).toBe(true);
  });

  it('publishing-accounts get requires a UUID on the route only', () => {
    const uuid = '11111111-1111-4111-8111-111111111111';
    expect(GetPersonaPublishingAccountsSchema.safeParse({ personaId: uuid }).success).toBe(true);
    expect(parsePersonaPublishingAccountsQuery(new URLSearchParams({ personaId: uuid })).ok).toBe(true);
    expect(GetPersonaPublishingAccountsSchema.safeParse({ personaId: 'p-1' }).success).toBe(true);
    const parsed = parsePersonaPublishingAccountsQuery(new URLSearchParams({ personaId: 'p-1' }));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toBe('personaId must be a UUID.');
    const missing = parsePersonaPublishingAccountsQuery(new URLSearchParams({}));
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.error).toBe('personaId is required.');
  });
});
