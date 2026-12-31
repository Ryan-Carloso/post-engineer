export const telegramStrings = {
  accounts: {
    telegramLabel: 'Telegram',
    telegramDescription: 'Publish videos, photos and audio to your Telegram channels and groups with your own bot.',
    telegramConnectTitle: 'Connect Telegram',
    telegramConnectHint:
      'Telegram has no OAuth: you publish through a bot you create with @BotFather. The bot token is stored encrypted and never shown again.',
    telegramTokenLabel: 'Bot token (from @BotFather)',
    telegramChatLabel: 'Chat ID or @username',
    telegramConnect: 'Connect Telegram',
    telegramKindChannel: 'Channel',
    telegramKindGroup: 'Group',
    telegramSetupTitle: 'How to set it up',
    telegramSetupBotFather: 'Open @BotFather in Telegram, send /newbot and follow the steps. Copy the token it gives you.',
    telegramSetupAddChannel: 'Open your channel, add the bot as an administrator and grant it permission to post messages.',
    telegramSetupAddGroup: 'Open your group, add the bot as a member. If the group only lets admins send messages, promote the bot to administrator.',
    telegramSetupChatId: 'Paste the public @username of the chat, or its numeric chat ID (channels and supergroups start with -100). Tip: without a public @username, send a message in the chat — or forward one of its messages to your bot — and open https://api.telegram.org/bot<TOKEN>/getUpdates with your token; the ID is in chat.id (in forward_from_chat.id if you forwarded). Do not share that link: it contains your token.',
    telegramSecurityHint:
      'The bot token is like a password: anyone with it can post as your bot. Keep it private — if it leaks, revoke it with /revoke in @BotFather.',
    telegramConnectError: 'Could not connect Telegram. Check the bot token, the chat and that the bot can post there.',
    telegramErrorToken: 'Telegram rejected the bot token. Copy a fresh token from @BotFather and try again.',
    telegramErrorChatNotFound: 'Telegram could not find that chat. Check the chat ID or @username, and that the bot was added to it.',
    telegramErrorIsGroup: 'That chat is a group, not a channel. Pick Group above and try again.',
    telegramErrorIsChannel: 'That chat is a channel, not a group. Pick Channel above and try again.',
    telegramErrorNotMember: 'The bot is not in that chat yet. Add it in Telegram first, then try again.',
    telegramErrorCannotPost: 'The bot cannot post there yet. Make it an administrator who can post (channel) or let it send messages (group).',
  },
};
