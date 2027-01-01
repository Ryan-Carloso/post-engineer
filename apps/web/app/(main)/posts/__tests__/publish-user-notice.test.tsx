import '@testing-library/jest-dom/vitest';
import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

import { I18nProvider } from '@/lib/i18n/provider';
import { PublishAccountNotices } from '../publish-user-notice';

beforeEach(() => {
  window.localStorage.clear();
  window.localStorage.setItem('social-hub-locale', 'en');
});

describe('PublishAccountNotices', () => {
  it('tells the owner to check the WordPress account role on permission denied', () => {
    render(
      <I18nProvider>
        <PublishAccountNotices
          userNotices={[
            {
              provider: 'wordpress',
              accountId: 'https://example.com/blog:7',
              code: 'permission_denied',
              requiresUser: true,
              notice: 'fallback notice',
            },
          ]}
        />
      </I18nProvider>,
    );
    expect(
      screen.getByText(
        'WordPress refused this post because the connected user does not have permission to publish or upload media. Check the account role and permissions on the provider, then retry the post.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText('fallback notice')).not.toBeInTheDocument();
  });

  it('says who can lift the test access of the Pinterest app', () => {
    render(
      <I18nProvider>
        <PublishAccountNotices
          userNotices={[
            { provider: 'pinterest', accountId: 'p1', code: 'provider_app_trial', requiresUser: true, notice: 'fallback notice' },
          ]}
        />
      </I18nProvider>,
    );
    expect(
      screen.getByText(
        'The app connected to Pinterest only has test access, which cannot create posts. Whoever manages the app must request Standard access in the Pinterest developer portal. Reconnecting the account does not help.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText('fallback notice')).not.toBeInTheDocument();
  });

  it('tells the owner to check the site URL and REST API when WordPress is unreachable', () => {
    render(
      <I18nProvider>
        <PublishAccountNotices
          userNotices={[
            {
              provider: 'wordpress',
              accountId: 'https://example.com/blog:7',
              code: 'provider_unavailable',
              requiresUser: true,
              notice: 'fallback notice',
            },
          ]}
        />
      </I18nProvider>,
    );
    expect(
      screen.getByText(
        'WordPress could not be reached at the configured site URL or its API is blocked. Check the site URL and that the REST API is enabled and not blocked, then retry the post.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText('fallback notice')).not.toBeInTheDocument();
  });

  it('localizes retries_exhausted instead of showing the raw server notice', () => {
    render(
      <I18nProvider>
        <PublishAccountNotices
          userNotices={[
            {
              provider: 'youtube',
              accountId: 'UC1',
              code: 'retries_exhausted',
              requiresUser: true,
              notice: 'YouTube did not publish after 3 attempts.',
            },
          ]}
        />
      </I18nProvider>,
    );
    expect(
      screen.getByText('YouTube did not publish after 3 attempts.'),
    ).toBeInTheDocument();
  });

  it('shows generic unreachable guidance for a non-WordPress provider', () => {
    render(
      <I18nProvider>
        <PublishAccountNotices
          userNotices={[
            {
              provider: 'youtube',
              accountId: 'UC1',
              code: 'provider_unavailable',
              requiresUser: true,
              notice: 'fallback notice',
            },
          ]}
        />
      </I18nProvider>,
    );
    expect(
      screen.getByText(
        'YouTube could not be reached. Check the account connection with the provider, then retry the post.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/REST API/)).not.toBeInTheDocument();
  });
});
