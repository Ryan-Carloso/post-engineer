import '@testing-library/jest-dom/vitest';
import { fireEvent, render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/image', () => ({
  default: ({ src, alt, onError }: { src: string; alt: string; onError: () => void }) => <img src={src} alt={alt} onError={onError} />,
}));

import { SlotThumb } from '../slot-thumb';

describe('SlotThumb', () => {
  it('shows the first frame of a video', () => {
    const { container } = render(<SlotThumb media={{ kind: 'upload', url: 'https://m.test/a.mp4', contentType: 'video/mp4' }} />);
    expect(container.querySelector('video')).toHaveAttribute('src', 'https://m.test/a.mp4#t=0.1');
  });

  it('falls back to the icon when the picture does not load, and tries again for a new one', () => {
    const { container, rerender } = render(<SlotThumb media={{ kind: 'image', url: 'https://m.test/a.png', contentType: 'image/png' }} />);
    const image = container.querySelector('img');
    if (image === null) throw new Error('no image');
    fireEvent.error(image);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('svg')).not.toBeNull();
    rerender(<SlotThumb media={{ kind: 'image', url: 'https://m.test/b.png', contentType: 'image/png' }} />);
    expect(container.querySelector('img')).toHaveAttribute('src', 'https://m.test/b.png');
  });

  it('shows only the icon without media', () => {
    const { container } = render(<SlotThumb media={null} />);
    expect(container.querySelector('img, video')).toBeNull();
    expect(container.querySelector('svg')).not.toBeNull();
  });
});
