import type { TranslationKey } from '@/lib/i18n';
import type { AccountProvider } from '@/lib/providers/registry';

interface ProviderGlyph {
  label: string;
  className: string;
  path: string;
  fillRule?: 'evenodd';
}

const PROVIDER_GLYPHS: Record<AccountProvider, ProviderGlyph> = {
  youtube: {
    label: 'youtube',
    className: 'text-[#ff2d20]',
    path:
      'M23.5 6.2a3 3 0 0 0-2.1-2.1C19.5 3.5 12 3.5 12 3.5s-7.5 0-9.4.6A3 3 0 0 0 .5 6.2 31.3 31.3 0 0 0 0 12a31.3 31.3 0 0 0 .5 5.8 3 3 0 0 0 2.1 2.1c1.9.6 9.4.6 9.4.6s7.5 0 9.4-.6a3 3 0 0 0 2.1-2.1A31.3 31.3 0 0 0 24 12a31.3 31.3 0 0 0-.5-5.8ZM9.6 15.6V8.4L15.8 12l-6.2 3.6Z',
  },
  instagram: {
    label: 'instagram',
    className: 'text-[#e1306c]',
    path:
      'M12 2.2c3.2 0 3.6 0 4.9.1 1.2.1 1.8.2 2.2.4.6.2 1 .5 1.4.9.4.4.7.8.9 1.4.2.4.4 1 .4 2.2.1 1.3.1 1.7.1 4.9s0 3.6-.1 4.9c-.1 1.2-.2 1.8-.4 2.2a3.8 3.8 0 0 1-.9 1.4c-.4.4-.8.7-1.4.9-.4.2-1 .4-2.2.4-1.3.1-1.7.1-4.9.1s-3.6 0-4.9-.1c-1.2-.1-1.8-.2-2.2-.4a3.8 3.8 0 0 1-1.4-.9 3.8 3.8 0 0 1-.9-1.4c-.2-.4-.4-1-.4-2.2-.1-1.3-.1-1.7-.1-4.9s0-3.6.1-4.9c.1-1.2.2-1.8.4-2.2.2-.6.5-1 .9-1.4.4-.4.8-.7 1.4-.9.4-.2 1-.4 2.2-.4 1.3-.1 1.7-.1 4.9-.1Zm0 4.3a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11Zm0 2a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7Zm5.8-3.5a1.3 1.3 0 1 1 0 2.6 1.3 1.3 0 0 1 0-2.6Z',
  },
  bluesky: {
    label: 'bluesky',
    className: 'text-[#1185fe]',
    path:
      'M12 10.8c-1.1-2.1-4-6-6.7-7.9C2.7 1.1 1.7 1.4 1 1.7c-.8.4-1 1.6-1 2.3 0 .7.4 5.5.6 6.3.8 2.6 3.5 3.5 6 3.2-3.7.6-7 1.9-2.7 6.7 4.8 5 6.6-1.1 7.9-4.1 1.3 3 2.6 8.9 7.8 4.1 4.5-4.8 1-6.1-2.7-6.7 2.5.3 5.2-.6 6-3.2.2-.8.7-5.6.7-6.3 0-.7-.2-1.9-1-2.3-.7-.3-1.7-.6-4.3 1.2C16 4.8 13.1 8.7 12 10.8Z',
  },
  linkedin: {
    label: 'linkedin',
    className: 'text-[#0a66c2]',
    path:
      'M20.4 20.4h-3.5v-5.5c0-1.3 0-3-1.9-3s-2.1 1.4-2.1 2.9v5.6H9.4V9h3.4v1.6h.1a3.7 3.7 0 0 1 3.4-1.9c3.6 0 4.2 2.4 4.2 5.4v6.3ZM5.3 7.4a2 2 0 1 1 0-4.1 2 2 0 0 1 0 4.1ZM7.1 20.4H3.6V9h3.5v11.4Z',
  },
  threads: {
    label: 'threads',
    className: 'text-foreground',
    path:
      'M12.186 24h-.007c-3.581-.024-6.334-1.205-8.184-3.509C2.35 18.44 1.5 15.586 1.472 12.01v-.017c.03-3.579.879-6.43 2.525-8.482C5.845 1.205 8.6.024 12.18 0h.014c2.746.02 5.043.725 6.826 2.098 1.677 1.29 2.858 3.13 3.509 5.467l-2.04.569c-1.104-3.96-3.898-5.984-8.304-6.015-2.91.022-5.11.936-6.54 2.717C4.307 6.504 3.616 8.914 3.589 12c.027 3.086.718 5.496 2.057 7.164 1.43 1.783 3.631 2.698 6.54 2.717 2.623-.02 4.358-.631 5.8-2.045 1.647-1.613 1.618-3.593 1.09-4.798-.31-.71-.873-1.3-1.634-1.75-.192 1.352-.622 2.446-1.284 3.272-.886 1.102-2.14 1.704-3.73 1.79-1.202.065-2.361-.218-3.259-.801-1.063-.689-1.685-1.74-1.752-2.964-.065-1.19.408-2.285 1.33-3.082.88-.76 2.119-1.207 3.583-1.291a13.853 13.853 0 0 1 3.02.142c-.126-.742-.375-1.332-.75-1.757-.513-.586-1.308-.883-2.359-.89h-.029c-.844 0-1.992.232-2.721 1.32L7.734 7.847c.98-1.454 2.568-2.256 4.478-2.256h.044c3.194.02 5.097 1.975 5.287 5.388.108.046.216.094.321.142 1.49.7 2.58 1.761 3.154 3.07.797 1.82.871 4.79-1.548 7.158-1.85 1.81-4.094 2.628-7.277 2.65Zm1.003-11.69c-.242 0-.487.007-.739.021-1.836.103-2.98.946-2.916 2.143.067 1.256 1.452 1.839 2.784 1.767 1.224-.065 2.818-.543 3.086-3.71a10.5 10.5 0 0 0-2.215-.221z',
  },
  facebook: {
    label: 'facebook',
    className: 'text-[#0866ff]',
    path:
      'M24 12.07C24 5.41 18.63 0 12 0S0 5.4 0 12.07C0 18.1 4.39 23.1 10.13 24v-8.44H7.08v-3.49h3.04V9.41c0-3.02 1.8-4.7 4.54-4.7 1.31 0 2.68.24 2.68.24v2.97h-1.5c-1.5 0-1.96.93-1.96 1.89v2.26h3.32l-.53 3.5h-2.8V24C19.62 23.1 24 18.1 24 12.07Z',
  },
  pinterest: {
    label: 'pinterest',
    className: 'text-[#e60023]',
    path:
      'M12.017 0C5.396 0 .029 5.367.029 11.987c0 5.079 3.158 9.417 7.618 11.162-.105-.949-.199-2.403.041-3.439.219-.937 1.406-5.957 1.406-5.957s-.359-.72-.359-1.781c0-1.663.967-2.911 2.168-2.911 1.024 0 1.518.769 1.518 1.688 0 1.029-.653 2.567-.992 3.992-.285 1.193.6 2.165 1.775 2.165 2.128 0 3.768-2.245 3.768-5.487 0-2.861-2.063-4.869-5.008-4.869-3.41 0-5.409 2.562-5.409 5.199 0 1.033.394 2.143.889 2.741.099.12.112.225.085.345-.09.375-.293 1.199-.334 1.363-.053.225-.172.271-.401.165-1.495-.69-2.433-2.878-2.433-4.646 0-3.776 2.748-7.252 7.92-7.252 4.158 0 7.392 2.967 7.392 6.923 0 4.136-2.607 7.464-6.227 7.464-1.216 0-2.359-.631-2.748-1.378l-.748 2.853c-.271 1.043-1.002 2.35-1.492 3.146C9.57 23.812 10.763 24 12.017 24c6.627 0 11.985-5.365 11.985-11.987C24.002 5.367 18.644 0 12.017 0Z',
  },
  '3speak': {
    label: '3speak',
    className: 'text-foreground',
    path: 'M8 5.5v13l11-6.5-11-6.5Z',
  },
  rumble: {
    label: 'rumble',
    className: 'text-[#85c742]',
    fillRule: 'evenodd',
    path:
      'M5 2h14a3 3 0 0 1 3 3v14a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3V5a3 3 0 0 1 3-3ZM10 8.2v7.6L16.8 12 10 8.2Z',
  },
  fanvue: {
    label: 'fanvue',
    className: 'text-foreground',
    path: 'M6 3h12v3.5H10v3.5h6v3.5h-6V21H6V3Z',
  },
  kick: {
    label: 'kick',
    className: 'text-[#53fc18]',
    path: 'M4 3h4.5v7.2L15 3h5.4l-7 8.1L20.8 21h-5.6l-6.7-8.6V21H4V3Z',
  },
  telegram: {
    label: 'telegram',
    className: 'text-[#229ed9]',
    path:
      'M21.9 4.6c.2-1-.6-1.7-1.5-1.3L2.7 10c-1 .4-1 1.8.2 2.1l4.4 1.4 1.7 5.3c.3.8 1.3 1 1.9.3l2.4-2.3 4.5 3.3c.8.6 2 .2 2.3-.8l2.6-14.7ZM8.5 12.6l9.5-6c.3-.2.6.2.3.4l-8 7.2-.3 3.2-1.5-4.8Z',
  },
  blogger: {
    label: 'blogger',
    className: 'text-[#ff5722]',
    path:
      'M14.5 2H9.5A7.5 7.5 0 0 0 2 9.5v5A7.5 7.5 0 0 0 9.5 22h5a7.5 7.5 0 0 0 7.5-7.5v-5A7.5 7.5 0 0 0 14.5 2Zm1.5 6h1a1.5 1.5 0 0 1 0 3h-1a1.5 1.5 0 0 1 0-3Zm-1 4h-4V9h4v3Zm1 5h-5v-3h5v3Z',
  },
} satisfies Record<AccountProvider, ProviderGlyph>;

export const PROVIDER_LABEL_KEYS = {
  youtube: 'accounts.youtubeLabel',
  instagram: 'accounts.instagramLabel',
  bluesky: 'accounts.blueskyLabel',
  linkedin: 'accounts.linkedinLabel',
  threads: 'accounts.threadsLabel',
  facebook: 'accounts.facebookLabel',
  pinterest: 'accounts.pinterestLabel',
  '3speak': 'accounts.threespeakLabel',
  rumble: 'accounts.rumbleLabel',
  fanvue: 'accounts.fanvueLabel',
  kick: 'accounts.kickLabel',
  telegram: 'accounts.telegramLabel',
  blogger: 'accounts.bloggerLabel',
} satisfies Record<AccountProvider, TranslationKey>;

export function ProviderIcon({ provider }: { provider: AccountProvider }) {
  const glyph = PROVIDER_GLYPHS[provider];
  return (
    <span role="img" aria-label={glyph.label} className={`inline-flex ${glyph.className}`}>
      <svg viewBox="0 0 24 24" className="size-5" fill="currentColor" aria-hidden="true">
        <path d={glyph.path} fillRule={glyph.fillRule} />
      </svg>
    </span>
  );
}
