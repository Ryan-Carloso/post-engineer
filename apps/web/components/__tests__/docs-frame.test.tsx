import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/components/site-footer', () => ({ default: () => <footer data-testid="footer" /> }));

import DocsFrame from '../docs-frame';
import DocsLayout from '@/app/docs/layout';
import HelpLayout from '@/app/help/layout';
import EnHelpLayout from '@/app/en/help/layout';

describe('DocsFrame', () => {
  it('renders children inside the centered main column with the site footer', () => {
    const { container } = render(
      <DocsFrame>
        <p>Doc body</p>
      </DocsFrame>,
    );
    const main = container.querySelector('main');
    expect(main).not.toBeNull();
    expect(main).toHaveClass('mx-auto', 'w-full', 'max-w-3xl', 'flex-1', 'px-5', 'py-16');
    expect(screen.getByText('Doc body')).toBeInTheDocument();
    expect(screen.getByTestId('footer')).toBeInTheDocument();
    expect(container.firstElementChild).toHaveClass('flex', 'min-h-screen', 'flex-col', 'bg-surface');
  });

  it.each([
    ['docs', DocsLayout],
    ['help', HelpLayout],
    ['en help', EnHelpLayout],
  ])('the %s layout wraps children in the docs frame', (_name, Layout) => {
    render(
      <Layout>
        <p>Page body</p>
      </Layout>,
    );
    expect(screen.getByText('Page body')).toBeInTheDocument();
    expect(screen.getByTestId('footer')).toBeInTheDocument();
  });
});
