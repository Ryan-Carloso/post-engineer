import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/components/site-footer', () => ({ default: () => <footer data-testid="footer" /> }));

import { PublicFrame } from '../public-frame';
import DocsLayout from '@/app/docs/layout';
import HelpLayout from '@/app/help/layout';
import EnHelpLayout from '@/app/en/help/layout';

describe('PublicFrame', () => {
  it('renders children inside the centered main column with the site footer', () => {
    const { container } = render(
      <PublicFrame>
        <p>Doc body</p>
      </PublicFrame>,
    );
    const main = container.querySelector('main');
    expect(main).not.toBeNull();
    expect(main).toHaveClass('mx-auto', 'w-full', 'max-w-3xl', 'flex-1', 'px-5', 'py-16');
    expect(screen.getByText('Doc body')).toBeInTheDocument();
    expect(screen.getByTestId('footer')).toBeInTheDocument();
    expect(container.firstElementChild).toHaveClass('flex', 'min-h-screen', 'flex-col', 'bg-surface');
  });

  it('renders a header slot and a custom main layout', () => {
    const { container } = render(
      <PublicFrame header={<header>Topo</header>} mainClassName="flex-1">
        <p>Landing body</p>
      </PublicFrame>,
    );
    expect(screen.getByText('Topo')).toBeInTheDocument();
    const main = container.querySelector('main');
    expect(main).toHaveClass('flex-1');
    expect(main).not.toHaveClass('max-w-3xl');
  });

  it.each([
    ['docs', DocsLayout],
    ['help', HelpLayout],
    ['en help', EnHelpLayout],
  ])('the %s layout wraps children in the public frame', (_name, Layout) => {
    render(
      <Layout>
        <p>Page body</p>
      </Layout>,
    );
    expect(screen.getByText('Page body')).toBeInTheDocument();
    expect(screen.getByTestId('footer')).toBeInTheDocument();
  });
});
