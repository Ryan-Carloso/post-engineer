import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ComponentProps } from 'react';

const h = vi.hoisted(() => ({
  searchParams: '',
}));

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(h.searchParams),
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: ComponentProps<'a'> & { href: string }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));
vi.mock('next/image', () => ({
  default: ({ alt, unoptimized, ...props }: ComponentProps<'img'> & { unoptimized?: boolean }) => (
    <img alt={alt} data-unoptimized={unoptimized === true ? 'true' : undefined} {...props} />
  ),
}));
vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));

import TumblrConnectPage from '../page';

const AVATAR = 'https://64.media.tumblr.com/avatar.jpg';

const BLOGS = [
  {
    blogIdentifier: 'uuid-1',
    blogName: 'alpha',
    blogTitle: 'Alpha Blog',
    blogUrl: 'https://alpha.tumblr.com',
    profilePictureUrl: AVATAR,
  },
  {
    blogIdentifier: 'beta',
    blogName: 'beta',
    blogTitle: null,
    blogUrl: null,
    profilePictureUrl: null,
  },
];

const ACCOUNT = {
  provider: 'tumblr',
  recordId: 'row-1',
  providerAccountId: 'beta',
  accountName: 'beta',
  blogIdentifier: 'beta',
  blogName: 'beta',
  blogTitle: null,
  connectedAt: 1,
  lastUsed: 1,
};

function jsonResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

const fetchMock = vi.fn();
const postMessage = vi.fn();
const closeWindow = vi.fn();

function openWindow(): void {
  Object.defineProperty(window, 'opener', {
    value: { postMessage },
    configurable: true,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  h.searchParams = 'state=state-1&flow=flow-1';
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(window, 'close').mockImplementation(closeWindow);
  window.localStorage.clear();
  openWindow();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.localStorage.clear();
});

async function renderReady(): Promise<ReturnType<typeof render>> {
  fetchMock.mockResolvedValueOnce(jsonResponse(200, { success: true, blogs: BLOGS }));
  const result = render(<TumblrConnectPage />);
  await screen.findAllByRole('radio');
  return result;
}

describe('TumblrConnectPage', () => {
  it('shows the loading state while blogs are being fetched', async () => {
    const pending = deferred<Response>();
    fetchMock.mockReturnValueOnce(pending.promise);
    render(<TumblrConnectPage />);
    expect(screen.getByRole('status')).toHaveTextContent('accounts.tumblrSelectLoading');
    expect(fetchMock).toHaveBeenCalledWith('/api/tumblr-connect/blogs?state=state-1');
    pending.resolve(jsonResponse(200, { success: true, blogs: BLOGS }));
    await waitFor(() => {
      expect(screen.queryByText('accounts.tumblrSelectLoading')).not.toBeInTheDocument();
    });
  });

  it('treats a missing state as an expired selection without calling the API', async () => {
    h.searchParams = '';
    render(<TumblrConnectPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('accounts.tumblrSelectExpired');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByRole('link', { name: 'accounts.tumblrSelectReconnect' })).toHaveAttribute(
      'href',
      '/accounts',
    );
  });

  it('renders the blog list with title fallback, avatar and the first blog selected', async () => {
    await renderReady();
    const radios = screen.getAllByRole('radio') as HTMLInputElement[];
    expect(radios).toHaveLength(2);
    expect(radios[0].checked).toBe(true);
    expect(radios[1].checked).toBe(false);
    expect(screen.getByText('Alpha Blog')).toBeInTheDocument();
    expect(screen.getByText('alpha, https://alpha.tumblr.com')).toBeInTheDocument();
    const avatar = screen.getByAltText('alpha');
    expect(avatar).toHaveAttribute('src', AVATAR);
    expect(avatar).toHaveAttribute('data-unoptimized', 'true');
    expect(screen.getAllByText('beta')).toHaveLength(2);
    expect(screen.queryByAltText('beta')).not.toBeInTheDocument();
    fireEvent.click(radios[1]);
    expect(radios[1].checked).toBe(true);
    expect(radios[0].checked).toBe(false);
  });

  it('submits the selected blog, posts the account to the opener, mirrors it in localStorage and closes', async () => {
    await renderReady();
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { success: true, account: ACCOUNT }));
    const radios = screen.getAllByRole('radio') as HTMLInputElement[];
    fireEvent.click(radios[1]);
    fireEvent.click(screen.getByRole('button', { name: 'accounts.tumblrSelectConfirm' }));
    await waitFor(() => {
      expect(closeWindow).toHaveBeenCalledTimes(1);
    });
    expect(fetchMock).toHaveBeenNthCalledWith(2, '/api/tumblr-connect/select', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state: 'state-1', blogIdentifier: 'beta' }),
    });
    const payload = { type: 'tumblr-oauth-success', account: ACCOUNT };
    expect(postMessage).toHaveBeenCalledWith(payload, window.location.origin);
    const stored = JSON.parse(
      window.localStorage.getItem('post-engineer.oauth-popup-result') ?? 'null',
    ) as { at: number; flowId: string; payload: typeof payload } | null;
    expect(stored).not.toBeNull();
    expect(stored?.flowId).toBe('flow-1');
    expect(typeof stored?.at).toBe('number');
    expect(stored?.payload).toEqual(payload);
    expect(screen.getByRole('status')).toHaveTextContent('accounts.tumblrSelectConnected');
    expect(screen.getByRole('status')).toHaveClass('text-success');
  });

  it('finishes without an opener but still stores the result and closes', async () => {
    Object.defineProperty(window, 'opener', { value: null, configurable: true });
    await renderReady();
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { success: true, account: ACCOUNT }));
    fireEvent.click(screen.getByRole('button', { name: 'accounts.tumblrSelectConfirm' }));
    await waitFor(() => {
      expect(closeWindow).toHaveBeenCalledTimes(1);
    });
    expect(postMessage).not.toHaveBeenCalled();
    expect(window.localStorage.getItem('post-engineer.oauth-popup-result')).not.toBeNull();
  });

  it('shows the expired state when the blog list answers 410', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(410, { success: false, code: 'TUMBLR_BLOG_SELECTION_EXPIRED' }));
    render(<TumblrConnectPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('accounts.tumblrSelectExpired');
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
  });

  it('shows an error state when the blog list payload is empty or invalid', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { success: true, blogs: [] }));
    const { unmount } = render(<TumblrConnectPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('accounts.tumblrSelectFailed');
    unmount();
    fetchMock.mockResolvedValueOnce(jsonResponse(502, { success: false, code: 'TUMBLR_BLOG_CONNECT_FAILED' }));
    render(<TumblrConnectPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('accounts.tumblrSelectFailed');
  });

  it('shows an error state when the blog list request throws', async () => {
    fetchMock.mockRejectedValueOnce(new Error('network down'));
    render(<TumblrConnectPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('accounts.tumblrSelectFailed');
  });

  it('maps the select 410 response to the expired state', async () => {
    await renderReady();
    fetchMock.mockResolvedValueOnce(jsonResponse(410, { success: false, code: 'TUMBLR_BLOG_SELECTION_EXPIRED' }));
    fireEvent.click(screen.getByRole('button', { name: 'accounts.tumblrSelectConfirm' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('accounts.tumblrSelectExpired');
    expect(postMessage).not.toHaveBeenCalled();
    expect(closeWindow).not.toHaveBeenCalled();
  });

  it('maps TUMBLR_BLOG_NOT_AVAILABLE to its localized error and offers close', async () => {
    await renderReady();
    fetchMock.mockResolvedValueOnce(jsonResponse(404, { success: false, code: 'TUMBLR_BLOG_NOT_AVAILABLE' }));
    fireEvent.click(screen.getByRole('button', { name: 'accounts.tumblrSelectConfirm' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('accounts.tumblrSelectBlogUnavailable');
    fireEvent.click(screen.getByRole('button', { name: 'accounts.tumblrSelectClose' }));
    expect(closeWindow).toHaveBeenCalledTimes(1);
  });

  it('maps select failures and thrown select requests to the generic error state', async () => {
    const first = await renderReady();
    fetchMock.mockResolvedValueOnce(jsonResponse(502, { success: false, code: 'TUMBLR_BLOG_CONNECT_FAILED' }));
    fireEvent.click(screen.getByRole('button', { name: 'accounts.tumblrSelectConfirm' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('accounts.tumblrSelectFailed');
    first.unmount();

    fetchMock.mockResolvedValueOnce(jsonResponse(200, { success: true, blogs: BLOGS }));
    render(<TumblrConnectPage />);
    await screen.findAllByRole('radio');
    fetchMock.mockRejectedValueOnce(new Error('select network down'));
    fireEvent.click(screen.getByRole('button', { name: 'accounts.tumblrSelectConfirm' }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenLastCalledWith(
        '/api/tumblr-connect/select',
        expect.objectContaining({ method: 'POST' }),
      );
    });
    expect(await screen.findByRole('alert')).toHaveTextContent('accounts.tumblrSelectFailed');
    expect(postMessage).not.toHaveBeenCalled();
    expect(closeWindow).not.toHaveBeenCalled();
  });
});
