import '@testing-library/jest-dom/vitest';
import { act, useEffect } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { BoneyardSkeleton } from '../boneyard-skeleton';

describe('BoneyardSkeleton', () => {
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
