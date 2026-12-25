import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mergeLcov } from './merge-lcov.mjs';

describe('mergeLcov', () => {
  it('sums line hits across shards and recomputes totals', () => {
    const merged = mergeLcov([
      [
        'SF:app.tsx',
        'FN:1,render',
        'FNDA:1,render',
        'DA:1,1',
        'DA:2,0',
        'end_of_record',
      ].join('\n'),
      [
        'SF:app.tsx',
        'FN:1,render',
        'FNDA:2,render',
        'DA:1,0',
        'DA:2,3',
        'BRDA:2,0,0,1',
        'BRDA:2,0,1,-',
        'end_of_record',
      ].join('\n'),
    ]);
    assert.equal(merged, [
      'SF:app.tsx',
      'FN:1,render',
      'FNDA:3,render',
      'FNF:1',
      'FNH:1',
      'DA:1,1',
      'DA:2,3',
      'LF:2',
      'LH:2',
      'BRDA:2,0,0,1',
      'BRDA:2,0,1,-',
      'BRF:2',
      'BRH:1',
      'end_of_record',
    ].join('\n'));
  });

  it('merges numeric branch hits with not-reached markers from either shard', () => {
    const merged = mergeLcov([
      'SF:a.ts\nBRDA:1,0,0,-\nBRDA:1,0,1,2\nBRDA:1,0,2,-\nend_of_record\n',
      'SF:a.ts\nBRDA:1,0,0,3\nBRDA:1,0,1,-\nBRDA:1,0,2,-\nend_of_record\n',
    ]);
    assert.ok(merged.includes('BRDA:1,0,0,3'));
    assert.ok(merged.includes('BRDA:1,0,1,2'));
    assert.ok(merged.includes('BRDA:1,0,2,-'));
    assert.ok(merged.includes('BRF:3'));
    assert.ok(merged.includes('BRH:2'));
  });

  it('keeps files that only one shard covered and sorts them by path', () => {
    const merged = mergeLcov([
      'SF:b.ts\nDA:3,1\nend_of_record\n',
      'SF:a.ts\nDA:1,2\nend_of_record\n',
    ]);
    assert.match(merged, /^SF:a\.ts/);
    assert.ok(merged.includes('SF:b.ts'));
    assert.ok(merged.includes('DA:3,1'));
  });

  it('merges duplicate records for the same file inside one input and preserves checksums', () => {
    const merged = mergeLcov([
      'SF:a.ts\nDA:1,1,abc\nend_of_record\nSF:a.ts\nDA:1,2,abc\nFNDA:1,run\nend_of_record\n',
    ]);
    assert.ok(merged.includes('DA:1,3,abc'));
    assert.ok(merged.includes('FNDA:1,run'));
  });

  it('returns an empty string when no inputs exist', () => {
    assert.equal(mergeLcov([]), '');
  });
});
