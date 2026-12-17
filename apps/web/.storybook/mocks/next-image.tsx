import type { ImgHTMLAttributes } from 'react';

type NextImageProps = ImgHTMLAttributes<HTMLImageElement> & {
  src: string | { src: string };
  alt: string;
  fill?: boolean;
  priority?: boolean;
};

export default function Image({ src, alt, fill: _fill, priority: _priority, width, height, ...props }: NextImageProps) {
  const resolvedSrc = typeof src === 'string' ? src : src.src;
  return <img src={resolvedSrc} alt={alt} width={width} height={height} {...props} />;
}
