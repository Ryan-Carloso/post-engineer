import { describe, expect, it } from 'vitest';

import { formatDate, formatTime } from '../post-card';

describe('formatDate and formatTime', () => {
  it('formats pt-BR dates with the month name in Portuguese', () => {
    expect(formatDate('2026-09-23T10:00:00.000Z', 'pt')).toMatch(/de set\. de 2026/);
    expect(formatTime('2026-09-23T10:00:00.000Z', 'pt')).toMatch(/^\d{1,2}:\d{2}$/);
  });
});
