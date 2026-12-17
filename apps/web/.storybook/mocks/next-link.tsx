import { forwardRef, type AnchorHTMLAttributes, type ReactNode } from 'react';

type NextLinkProps = AnchorHTMLAttributes<HTMLAnchorElement> & {
  href: string;
  children?: ReactNode;
  prefetch?: boolean | null;
  replace?: boolean;
  scroll?: boolean;
  legacyBehavior?: boolean;
};

const Link = forwardRef<HTMLAnchorElement, NextLinkProps>(function Link(
  { href, children, prefetch: _prefetch, replace: _replace, scroll: _scroll, legacyBehavior: _legacy, ...props },
  ref,
) {
  return (
    <a href={typeof href === 'string' ? href : '#'} ref={ref} {...props}>
      {children}
    </a>
  );
});

export default Link;
