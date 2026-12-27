import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { I18nProvider } from '@/lib/i18n/provider';
import { MastodonConnectDialog } from '@/components/ui/mastodon-connect-dialog';

function renderDialog(instance: string) {
  render(
    <I18nProvider>
      <MastodonConnectDialog
        title="Connect Mastodon"
        hint="Enter your instance."
        instanceLabel="Instance"
        submitLabel="Connect Mastodon"
        securityHint="You will be redirected."
        closeLabel="Close"
        instance={instance}
        error={null}
        pending={false}
        onInstanceChange={vi.fn()}
        onSubmit={vi.fn()}
        onClose={vi.fn()}
      />
    </I18nProvider>,
  );
}

describe('MastodonConnectDialog field-required hint', () => {
  it('names the instance field when it is empty', () => {
    renderDialog('');
    expect(screen.getByTestId('mastodon-field-required')).toHaveTextContent('Instance');
    expect(screen.getByTestId('mastodon-connect-button')).toBeDisabled();
  });

  it('names the instance field when it is only whitespace', () => {
    renderDialog('   ');
    expect(screen.getByTestId('mastodon-field-required')).toHaveTextContent('Instance');
  });

  it('hides the hint once an instance is entered', () => {
    renderDialog('mastodon.social');
    expect(screen.queryByTestId('mastodon-field-required')).not.toBeInTheDocument();
    expect(screen.getByTestId('mastodon-connect-button')).toBeEnabled();
  });
});
