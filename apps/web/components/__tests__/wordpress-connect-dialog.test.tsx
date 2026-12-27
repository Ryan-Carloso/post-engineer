import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { I18nProvider } from '@/lib/i18n/provider';
import { WordpressConnectDialog } from '@/components/ui/social-accounts-section';

function renderDialog(overrides: Partial<React.ComponentProps<typeof WordpressConnectDialog>> = {}) {
  const props: React.ComponentProps<typeof WordpressConnectDialog> = {
    title: 'Connect WordPress',
    hint: 'Use an Application Password.',
    siteUrlLabel: 'Site URL',
    usernameLabel: 'Username',
    passwordLabel: 'Application Password',
    submitLabel: 'Connect WordPress',
    securityHint: 'The password is encrypted.',
    closeLabel: 'Close',
    siteUrl: '',
    username: '',
    applicationPassword: '',
    error: null,
    pending: false,
    onSiteUrlChange: vi.fn(),
    onUsernameChange: vi.fn(),
    onPasswordChange: vi.fn(),
    onSubmit: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  };
  render(<I18nProvider><WordpressConnectDialog {...props} /></I18nProvider>);
  return props;
}

const FILLED = {
  siteUrl: 'https://example.com/blog',
  username: 'alice',
  applicationPassword: 'abcd efgh ijkl',
};

describe('WordpressConnectDialog', () => {
  it('labels the dialog with its title and shows every field', () => {
    renderDialog();
    expect(screen.getByRole('dialog', { name: 'Connect WordPress' })).toBeInTheDocument();
    expect(screen.getByTestId('wordpress-site-url-input')).toBeInTheDocument();
    expect(screen.getByTestId('wordpress-username-input')).toBeInTheDocument();
    expect(screen.getByTestId('wordpress-password-input')).toHaveAttribute('type', 'password');
    expect(screen.getByTestId('wordpress-connect-button')).toBeInTheDocument();
    expect(screen.getByTestId('wordpress-field-required')).toHaveTextContent('Site URL');
    expect(screen.getByText('Use an Application Password.')).toBeInTheDocument();
    expect(screen.getByText('The password is encrypted.')).toBeInTheDocument();
  });

  it('closes on backdrop mousedown, Escape and the close button, but not on inner mousedown', () => {
    const props = renderDialog();
    const dialog = screen.getByRole('dialog', { name: 'Connect WordPress' });
    fireEvent.mouseDown(screen.getByTestId('wordpress-site-url-input'));
    expect(props.onClose).not.toHaveBeenCalled();
    fireEvent.mouseDown(dialog.parentElement as HTMLElement);
    expect(props.onClose).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(props.onClose).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(props.onClose).toHaveBeenCalledTimes(3);
  });

  it.each([
    ['every field is empty', {}],
    ['only the site URL is filled', { siteUrl: FILLED.siteUrl }],
    ['only the username is filled', { username: FILLED.username }],
    ['only the password is filled', { applicationPassword: FILLED.applicationPassword }],
    ['the site URL holds only whitespace', { ...FILLED, siteUrl: '   ' }],
    ['the username holds only whitespace', { ...FILLED, username: '   ' }],
    ['the password holds only whitespace', { ...FILLED, applicationPassword: '   ' }],
    ['the connect is pending', { ...FILLED, pending: true }],
  ])('disables submit when %s', (_label, overrides) => {
    renderDialog(overrides);
    expect(screen.getByTestId('wordpress-connect-button')).toBeDisabled();
  });

  it('enables submit when every field is filled and not pending', () => {
    const props = renderDialog(FILLED);
    const button = screen.getByTestId('wordpress-connect-button');
    expect(button).not.toBeDisabled();
    fireEvent.click(button);
    expect(props.onSubmit).toHaveBeenCalledTimes(1);
  });

  it('shows the error and reports field changes', () => {
    const props = renderDialog({ error: 'WordPress rejected the credentials.' });
    expect(screen.getByTestId('wordpress-connect-error')).toHaveTextContent('WordPress rejected the credentials.');
    fireEvent.change(screen.getByTestId('wordpress-site-url-input'), { target: { value: 'https://example.com' } });
    expect(props.onSiteUrlChange).toHaveBeenCalledWith('https://example.com');
    fireEvent.change(screen.getByTestId('wordpress-username-input'), { target: { value: 'alice' } });
    expect(props.onUsernameChange).toHaveBeenCalledWith('alice');
    fireEvent.change(screen.getByTestId('wordpress-password-input'), { target: { value: 'abcd efgh' } });
    expect(props.onPasswordChange).toHaveBeenCalledWith('abcd efgh');
  });

  it('shows no error element without an error', () => {
    renderDialog(FILLED);
    expect(screen.queryByTestId('wordpress-connect-error')).not.toBeInTheDocument();
  });

  it('names the username once the site URL is filled', () => {
    renderDialog({ siteUrl: 'https://example.com/blog', username: '   ' });
    expect(screen.getByTestId('wordpress-field-required')).toHaveTextContent('Username');
  });

  it('names the application password once site and username are filled', () => {
    renderDialog({ siteUrl: 'https://example.com/blog', username: 'alice', applicationPassword: '   ' });
    expect(screen.getByTestId('wordpress-field-required')).toHaveTextContent('Application Password');
  });

  it('hides the field-required hint when every field is filled', () => {
    renderDialog(FILLED);
    expect(screen.queryByTestId('wordpress-field-required')).not.toBeInTheDocument();
  });
});
