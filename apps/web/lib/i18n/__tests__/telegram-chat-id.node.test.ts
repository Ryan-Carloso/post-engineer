import { describe, expect, it } from 'vitest';
import { telegramStrings as telegramStringsEn } from '../locales/en/telegram';
import { telegramStrings as telegramStringsPt } from '../locales/pt/telegram';

describe('issue 1439 telegram chat-id tip', () => {
  it.each([
    ['en', telegramStringsEn.accounts.telegramSetupChatId],
    ['pt', telegramStringsPt.accounts.telegramSetupChatId],
  ])('the %s guide does not send the user to a third-party bot', (_locale, copy) => {
    expect(copy).not.toContain('RawDataBot');
  });

  it.each([
    ['en', telegramStringsEn.accounts.telegramSetupChatId],
    ['pt', telegramStringsPt.accounts.telegramSetupChatId],
  ])('the %s guide explains the chat id with the user\'s own bot', (_locale, copy) => {
    expect(copy).toContain('api.telegram.org/bot');
    expect(copy).toContain('getUpdates');
    expect(copy).toContain('chat.id');
    expect(copy).toContain('-100');
  });
});
