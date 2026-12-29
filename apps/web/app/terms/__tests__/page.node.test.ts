import { describe, expect, it } from 'vitest';

import { metadata } from '../page';

describe('terms page metadata', () => {
  it('ships the Portuguese legal title in the server-rendered head', () => {
    expect(metadata.title).toBe('Termos de Serviço — Post Engineer');
  });
});
