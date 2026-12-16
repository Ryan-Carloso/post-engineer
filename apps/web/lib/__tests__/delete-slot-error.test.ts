import { describe, expect, it } from 'vitest';
import { deleteSlotErrorCopy } from '@/lib/delete-slot-error';
import { HttpStatusError } from '@/lib/errors';

const t = ((key: string) => key) as Parameters<typeof deleteSlotErrorCopy>[1];

describe('deleteSlotErrorCopy', () => {
  it('uses the not-found headline for a 404 and hides the detail', () => {
    expect(deleteSlotErrorCopy(new HttpStatusError('gone', 404), t)).toEqual({
      headline: 'posts.deleteErrorNotFound',
      detail: null,
    });
  });

  it('uses the conflict headline for a 409 and surfaces its message as detail', () => {
    expect(deleteSlotErrorCopy(new HttpStatusError('still publishing', 409), t)).toEqual({
      headline: 'posts.deleteErrorConflict',
      detail: 'still publishing',
    });
  });

  it('hides the detail of a 409 whose message is empty', () => {
    expect(deleteSlotErrorCopy(new HttpStatusError('', 409), t)).toEqual({
      headline: 'posts.deleteErrorConflict',
      detail: null,
    });
  });

  it('uses the generic headline for other HTTP statuses', () => {
    expect(deleteSlotErrorCopy(new HttpStatusError('boom', 500), t)).toEqual({
      headline: 'posts.deleteError',
      detail: null,
    });
    expect(deleteSlotErrorCopy(new HttpStatusError('teapot', 418), t)).toEqual({
      headline: 'posts.deleteError',
      detail: null,
    });
  });

  it('uses the generic headline for non-HTTP errors and hides their message', () => {
    expect(deleteSlotErrorCopy(new Error('network down'), t)).toEqual({
      headline: 'posts.deleteError',
      detail: null,
    });
  });

  it('uses the generic headline for non-error values', () => {
    for (const value of ['nope', null, undefined, 42, { message: 'x' }]) {
      expect(deleteSlotErrorCopy(value, t)).toEqual({ headline: 'posts.deleteError', detail: null });
    }
  });
});
