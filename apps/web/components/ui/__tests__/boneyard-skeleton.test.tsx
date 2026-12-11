import '@testing-library/jest-dom/vitest';
import { act, useEffect } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { BoneyardSkeleton } from '../boneyard-skeleton';

describe('BoneyardSkeleton', () => {
  afterEach(() => {
    delete (window as { __BONEYARD_BUILD?: boolean }).__BONEYARD_BUILD;
  });

  it('renders children while loading in CLI build capture mode', () => {
    (window as { __BONEYARD_BUILD?: boolean }).__BONEYARD_BUILD = true;
    render(
      <BoneyardSkeleton name="accounts" loading fallback={<p>loading</p>}>
        <p>real page</p>
      </BoneyardSkeleton>,
    );
    expect(screen.getByText('real page')).toBeInTheDocument();
    expect(screen.queryByText('loading')).not.toBeInTheDocument();
  });

  it('does not render children while loading outside build capture mode', () => {
    (window as { __BONEYARD_BUILD?: boolean }).__BONEYARD_BUILD = false;
    const { container } = render(
      <BoneyardSkeleton name="accounts" loading fallback={<p>loading</p>}>
        <p>real page</p>
      </BoneyardSkeleton>,
    );
    expect(container.querySelector('[data-boneyard="accounts"]')).toHaveAttribute('aria-busy', 'true');
    expect(container.querySelector('[data-boneyard-overlay]')).not.toBeNull();
    expect(container.querySelector('[data-boneyard-content]')).toHaveStyle({ visibility: 'hidden' });
  });

  it('mounts its children once across hydration', async () => {
    const onMount = vi.fn();
    function Child() {
      useEffect(() => {
        onMount();
      }, []);
      return <p>composer</p>;
    }
    const tree = (
      <BoneyardSkeleton name="new-post" loading={false} fallback={<p>loading</p>}>
        <Child />
      </BoneyardSkeleton>
    );
    const container = document.createElement('div');
    container.innerHTML = renderToString(tree);
    document.body.appendChild(container);
    let root: ReturnType<typeof hydrateRoot> | undefined;
    try {
      await act(async () => {
        root = hydrateRoot(container, tree);
      });
      expect(onMount).toHaveBeenCalledTimes(1);
      expect(container).toHaveTextContent('composer');
    } finally {
      await act(async () => {
        root?.unmount();
      });
      container.remove();
    }
  });
});
