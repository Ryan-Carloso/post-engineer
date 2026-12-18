import type { Preview } from '@storybook/react-vite';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from 'next-themes';
import type { CSSProperties, ReactNode } from 'react';

import { I18nProvider } from '../lib/i18n/provider';
import { installStorybookApiMocks } from './api-mocks';
import '../app/globals.css';

installStorybookApiMocks();

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false } },
});

const preview: Preview = {
  globalTypes: {
    theme: {
      description: 'Theme',
      defaultValue: 'light',
      toolbar: {
        title: 'Theme',
        icon: 'sun',
        items: [
          { value: 'light', title: 'Light' },
          { value: 'dark', title: 'Dark' },
        ],
        dynamicTitle: true,
      },
    },
  },
  decorators: [
    (Story, context) => {
      const theme = (context.globals.theme as string | undefined) ?? 'light';
      const wrapperStyle = {
        '--font-geist-sans': 'ui-sans-system, system-ui, sans-serif',
        '--font-geist-mono': 'ui-monospace, monospace',
        background: 'var(--background)',
        color: 'var(--foreground)',
        minHeight: '100%',
      } satisfies CSSProperties;
      const content: ReactNode = (
        <QueryClientProvider client={queryClient}>
          <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
            <I18nProvider>
              <Story />
            </I18nProvider>
          </ThemeProvider>
        </QueryClientProvider>
      );
      return (
        <div className={theme === 'dark' ? 'dark' : undefined} style={wrapperStyle}>
          <div style={{ padding: 16 }}>{content}</div>
        </div>
      );
    },
  ],
  parameters: {
    layout: 'fullscreen',
    controls: { matchers: { color: /(background|color)$/i, date: /Date$/i } },
  },
};

export default preview;
