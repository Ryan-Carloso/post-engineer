import type { ImgHTMLAttributes } from 'react';

type NextImageProps = ImgHTMLAttributes<HTMLImageElement> & {
  src: string | { src: string };
  alt: string;
  fill?: boolean;
  priority?: boolean;
};

export function resolveAssetSrc(src: string, baseUri: string): string {
  if (!src.startsWith('/') || src.startsWith('//')) return src;
  return new URL(src.slice(1), new URL('.', baseUri)).toString();
}

export default function Image({ src, alt, fill: _fill, priority: _priority, width, height, ...props }: NextImageProps) {
  const rawSrc = typeof src === 'string' ? src : src.src;
  const resolvedSrc = resolveAssetSrc(rawSrc, typeof document === 'undefined' ? 'http://localhost/' : document.baseURI);
  return <img src={resolvedSrc} alt={alt} width={width} height={height} {...props} />;
}
