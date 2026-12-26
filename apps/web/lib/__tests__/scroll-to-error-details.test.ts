import { afterEach, describe, expect, it } from 'vitest';
import { scrollToErrorField } from '@/lib/scroll-to-error';

afterEach(() => {
  document.body.innerHTML = '';
});

describe('scrollToErrorField inside a collapsed section', () => {
  it('opens the section that hides the field with the error', () => {
    document.body.innerHTML = '<details><summary>More</summary><section data-error-field="identity-card"></section></details>';
    scrollToErrorField('identity-card');
    expect(document.querySelector('details')?.open).toBe(true);
  });
});
