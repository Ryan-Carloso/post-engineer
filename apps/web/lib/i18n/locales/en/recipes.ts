export const recipesI18nEn = {
  title: 'API and MCP setup',
  subtitle:
      'Create your API key, connect your agent over MCP, and start publishing with your account.',
  copyFullPrompt: 'Copy this prompt',
  copyTitle: 'Full prompt',
  copiedPrompt: 'Copied!',
  copyFailed: "Couldn't copy. Select the text and copy it.",
  copyExplanation:
      'Copying puts the full prompt on your clipboard. Paste it into your agent — Cursor, Claude, Muse, OpenCode, or any agent — and it asks you what it needs, then runs with the Post Engineer MCP server.',
  copyNext:
      'Next: your agent writes the copy with the prompt, then publishes or schedules the media you made.',
  backToPrompts: 'Back to prompts',
  notFound: 'This prompt does not exist yet.',
  stepKeyTitle: 'Create your API key',
  stepKeyHint:
      'It connects your agent to your account. You can create several, one per agent.',
  stepSetupTitle: 'Send the setup prompt to your agent',
  stepSetupHint:
      'Paste it into Claude, Cursor, OpenCode, or any agent: it installs the Post Engineer MCP server. The prompt never carries your key: put the key in your agent configuration yourself.',
  signInCta: 'Sign in or create an account',
  signInHint: 'Sign in to create your API key. The setup prompt below uses it.',
} as const;
