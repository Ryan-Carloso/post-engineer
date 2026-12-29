import { describe, expect, it } from 'vitest';

import { metadata } from '../page';

describe('privacy page metadata', () => {
  it('ships the Portuguese legal title in the server-rendered head', () => {
    expect(metadata.title).toBe('Política de Privacidade — Post Engineer');
  });
});
