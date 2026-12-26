import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('next/image', () => ({
  default: ({ alt, unoptimized, ...props }: React.ComponentProps<'img'> & { unoptimized?: boolean }) => (
    <img alt={alt} data-resized={unoptimized !== true} {...props} />
  ),
}));

vi.mock('@/lib/ui', () => ({
  INPUT_CLASS: '',
  ImageIcon: () => <span data-testid="icon-image" />,
}));

const mockWarn = vi.fn();
const mockDebug = vi.fn();
const mockClientError = vi.fn();

vi.mock('@/lib/logger', () => ({
  logger: {
    warn: (...args: unknown[]) => mockWarn(...args),
    debug: (...args: unknown[]) => mockDebug(...args),
  },
}));

vi.mock('@/lib/client-logger', () => ({
  logClientError: (...args: unknown[]) => mockClientError(...args),
}));

import PersonaAvatar from '../persona-avatar';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('PersonaAvatar', () => {

  it('hides the photo until it loads, then fades it in', () => {
    render(<PersonaAvatar photoUrl="https://x.test/p.png" name="Viva Leve" />);

    expect(screen.getByAltText('Viva Leve')).toHaveClass('opacity-0');

    fireEvent.load(screen.getByAltText('Viva Leve'));

    expect(screen.getByAltText('Viva Leve')).not.toHaveClass('opacity-0');
  });

  it('hides the photo again while the next candidate loads after a failure', () => {
    render(<PersonaAvatar avatarUrl="https://x.test/a.png" photoUrl="https://x.test/l.png" name="Viva Leve" />);

    fireEvent.load(screen.getByAltText('Viva Leve'));
    expect(screen.getByAltText('Viva Leve')).not.toHaveClass('opacity-0');

    fireEvent.error(screen.getByAltText('Viva Leve'));

    expect(screen.getByAltText('Viva Leve')).toHaveAttribute('src', 'https://x.test/l.png');
    expect(screen.getByAltText('Viva Leve')).toHaveClass('opacity-0');
  });

  it('prefers the avatar over the photo', () => {
    render(<PersonaAvatar avatarUrl="https://x.test/a.png" photoUrl="https://x.test/p.png" name="Viva Leve" />);

    const image = screen.getByAltText('Viva Leve');
    expect(image).toHaveAttribute('src', 'https://x.test/a.png');
  });

  it('falls back to the photo when there is no avatar', () => {
    render(<PersonaAvatar photoUrl="https://x.test/p.png" name="Viva Leve" />);

    expect(screen.getByAltText('Viva Leve')).toHaveAttribute('src', 'https://x.test/p.png');
  });

  it('skips an empty avatar URL and uses the photo', () => {
    render(<PersonaAvatar avatarUrl="" photoUrl="https://x.test/p.png" name="Viva Leve" />);
    expect(screen.getByAltText('Viva Leve')).toHaveAttribute('src', 'https://x.test/p.png');
  });



  it('keeps initials for a non-Latin name (unicode-aware)', () => {
    render(<PersonaAvatar name="João Silva" />);

    expect(screen.getByText('JS')).toBeInTheDocument();
  });

  it('falls back to the glyph when the name has nothing usable', () => {
    render(<PersonaAvatar name="  " />);

    expect(screen.getByTestId('icon-image')).toBeInTheDocument();
  });

  it('drops a leading @ when building initials from a handle', () => {
    render(<PersonaAvatar name="@resenha.fut" />);

    expect(screen.getByText('RF')).toBeInTheDocument();
  });

  it('degrades to the initials when the image fails to load', () => {
    render(<PersonaAvatar avatarUrl="https://x.test/gone.png" name="Viva Leve" />);

    fireEvent.error(screen.getByAltText('Viva Leve'));

    expect(screen.queryByAltText('Viva Leve')).not.toBeInTheDocument();
    expect(screen.getByText('VL')).toBeInTheDocument();
  });

  it('falls through to the photo when the avatar fails', () => {
    render(
      <PersonaAvatar
        avatarUrl="https://x.test/a.png"
        photoUrl="https://x.test/p.png"
        name="Viva Leve"
      />,
    );
    fireEvent.error(screen.getByAltText('Viva Leve'));
    expect(screen.getByAltText('Viva Leve')).toHaveAttribute('src', 'https://x.test/p.png');
  });

  it('shows initials after avatar and photo both fail', () => {
    render(
      <PersonaAvatar
        avatarUrl="https://x.test/a.png"
        photoUrl="https://x.test/p.png"
        name="Viva Leve"
      />,
    );
    fireEvent.error(screen.getByAltText('Viva Leve'));
    fireEvent.error(screen.getByAltText('Viva Leve'));
    expect(screen.getByAltText('Viva Leve')).toHaveAttribute('src', 'https://x.test/p.png');
    fireEvent.error(screen.getByAltText('Viva Leve'));
    expect(screen.queryByAltText('Viva Leve')).not.toBeInTheDocument();
    expect(screen.getByText('VL')).toBeInTheDocument();
  });

  it('asks for a resized copy of a stored photo, never the full upload', () => {
    render(<PersonaAvatar photoUrl="https://x.test/p.png" name="Viva Leve" size={56} />);

    const image = screen.getByAltText('Viva Leve');
    expect(image).toHaveAttribute('src', 'https://x.test/p.png');
    expect(image).toHaveAttribute('data-resized', 'true');
  });

  it('shows the full photo when the resized copy cannot be made', () => {
    render(<PersonaAvatar photoUrl="https://x.test/p.png" name="Viva Leve" />);

    fireEvent.error(screen.getByAltText('Viva Leve'));

    const image = screen.getByAltText('Viva Leve');
    expect(image).toHaveAttribute('src', 'https://x.test/p.png');
    expect(image).toHaveAttribute('data-resized', 'false');
    expect(image).toHaveClass('opacity-0');
    fireEvent.load(image);
    expect(image).not.toHaveClass('opacity-0');
  });

  it('resizes a bundled sample avatar', () => {
    render(<PersonaAvatar avatarUrl="/caracter-samples/file-1.png" name="Viva Leve" />);

    expect(screen.getByAltText('Viva Leve')).toHaveAttribute('data-resized', 'true');
  });

  it.each([
    ['a photo on plain http storage, which the optimizer cannot reach', { photoUrl: 'http://127.0.0.1:9000/videos/p.png' }],
    ['an avatar on a host the app does not know', { avatarUrl: 'https://elsewhere.test/a.png' }],
    ['an inline avatar', { avatarUrl: 'data:image/png;base64,IA' }],
  ])('loads %s as it is', (_label, urls) => {
    render(<PersonaAvatar {...urls} name="Viva Leve" />);

    expect(screen.getByAltText('Viva Leve')).toHaveAttribute('data-resized', 'false');
  });

  it('ignores the error of a load aborted by unmount', () => {
    const { unmount } = render(<PersonaAvatar avatarUrl="https://x.test/ok.png" name="Viva Leve" />);
    const image = screen.getByAltText('Viva Leve');
    unmount();

    fireEvent.error(image);

    expect(mockWarn).not.toHaveBeenCalled();
  });

  it('warns (not errors) about a failed image with a redacted source', () => {
    render(
      <PersonaAvatar
        avatarUrl="https://abc.supabase.co/storage/v1/object/sign/personas/a.png?token=SECRET"
        name="Viva Leve"
      />,
    );

    fireEvent.error(screen.getByAltText('Viva Leve'));

    expect(mockClientError).not.toHaveBeenCalled();
    expect(mockWarn).toHaveBeenCalledTimes(1);
    const [message, metadata] = mockWarn.mock.calls[0] as [string, Record<string, unknown>];
    expect(message).toBe('[persona-avatar] avatar image failed to load');
    expect(metadata).toEqual({
      name: 'Viva Leve',
      source: 'https://abc.supabase.co/storage/v1/object/sign/personas/a.png',
    });
    expect(JSON.stringify(metadata)).not.toContain('SECRET');
  });


  it('logs a missing source once per candidate chain', () => {
    const { rerender } = render(<PersonaAvatar name="Nia" />);
    expect(mockDebug).toHaveBeenCalledTimes(1);
    rerender(<PersonaAvatar name="Nia" />);
    expect(mockDebug).toHaveBeenCalledTimes(1);
    rerender(<PersonaAvatar name="Nia" avatarUrl="https://cdn.example/a.png" />);
    expect(mockDebug).toHaveBeenCalledTimes(1);
    rerender(<PersonaAvatar name="Nia" />);
    expect(mockDebug).toHaveBeenCalledTimes(2);
  });
});
