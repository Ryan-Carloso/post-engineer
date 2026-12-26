import '@testing-library/jest-dom/vitest';
import { act, render, screen } from '@testing-library/react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import VersionBadge from '@/components/ui/version-badge';

const fetchMock = vi.fn();

function stubBuild(version: string, pr: string, build: string) {
  vi.stubEnv('VERSION', version);
  vi.stubEnv('PR_NUMBER', pr);
  vi.stubEnv('BUILD', build);
}

describe('VersionBadge', () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it.each([
    ['the PR number', '1.28.152', '152', '152', 'BETA - 1.28.152 (#152)'],
    ['the build number without a PR', '1.8.0', '', '502', 'BETA - 1.8.0 (502)'],
    ['the bare version without a build', '1.28', '', '', 'BETA - 1.28'],
    ['dev without build metadata', '', '', '', 'BETA - dev'],
  ])('renders %s on the first paint without a request', (_case, version, pr, build, label) => {
    stubBuild(version, pr, build);
    render(<VersionBadge />);
    expect(screen.getByTestId('version-badge').textContent).toBe(label);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('hydrates the server markup with the same label', async () => {
    stubBuild('1.28.152', '152', '152');
    const container = document.createElement('div');
    container.innerHTML = renderToString(<VersionBadge />);
    const serverMarkup = container.innerHTML;
    expect(container.textContent).toBe('BETA - 1.28.152 (#152)');
    const onRecoverableError = vi.fn();
    const root = await act(async () => hydrateRoot(container, <VersionBadge />, { onRecoverableError }));
    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(container.innerHTML).toBe(serverMarkup);
    act(() => root.unmount());
  });
});
