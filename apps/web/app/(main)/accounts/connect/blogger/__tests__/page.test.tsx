import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ComponentProps } from 'react';

const h = vi.hoisted(() => ({ searchParams: 'state=state-1&flow=flow-1' }));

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

import BloggerConnectPage from '../page';

const BLOGS = [
  {
    blogId: 'blog-1',
    blogName: 'Alice Writes',
    blogUrl: 'https://alice.example',
    customDomain: null,
    profilePictureUrl: null,
  },
];

const ACCOUNT = {
  provider: 'blogger',
  recordId: 'row-1',
  providerAccountId: 'blog-1',
  accountName: 'Alice Writes',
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

const fetchMock = vi.fn();
const postMessage = vi.fn();
const closeWindow = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  h.searchParams = 'state=state-1&flow=flow-1';
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(window, 'close').mockImplementation(closeWindow);
  window.localStorage.clear();
  Object.defineProperty(window, 'opener', {
    value: { postMessage },
    configurable: true,
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.localStorage.clear();
});

const BLOGS_WITH_PICTURE = [
  {
    blogId: 'blog-1',
    blogName: 'Alice Writes',
    blogUrl: 'https://alice.example',
    customDomain: null,
    profilePictureUrl: 'https://blogger.googleusercontent.com/img/avatar.jpg',
  },
];

describe('BloggerConnectPage', () => {
  it('shows the blog avatar straight from its host, without the optimizer', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { success: true, blogs: BLOGS_WITH_PICTURE }));
    render(<BloggerConnectPage />);
    const avatar = await screen.findByAltText('Alice Writes');
    expect(avatar).toHaveAttribute('src', 'https://blogger.googleusercontent.com/img/avatar.jpg');
    expect(avatar).toHaveAttribute('data-unoptimized', 'true');
  });
  it('still closes the popup when storing the popup result fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    fetchMock
      .mockResolvedValueOnce(jsonResponse(200, { success: true, blogs: BLOGS }))
      .mockResolvedValueOnce(jsonResponse(200, { success: true, account: ACCOUNT }));
    render(<BloggerConnectPage />);
    await screen.findByRole('radio');
    fireEvent.click(screen.getByRole('button', { name: 'accounts.bloggerSelectConfirm' }));
    await waitFor(() => expect(closeWindow).toHaveBeenCalledTimes(1));
    expect(postMessage).toHaveBeenCalledWith({ type: 'blogger-oauth-success', account: ACCOUNT }, window.location.origin);
    expect(warn).toHaveBeenCalled();
    setItem.mockRestore();
  });
});
