import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { assignSpecShards, listCypressSpecs } from './shard.mjs';

describe('assignSpecShards', () => {
  const specs = [
    { path: 'cypress/e2e/a.cy.ts', bytes: 500 },
    { path: 'cypress/e2e/b.cy.ts', bytes: 400 },
    { path: 'cypress/e2e/c.cy.ts', bytes: 300 },
    { path: 'cypress/e2e/d.cy.ts', bytes: 200 },
    { path: 'cypress/e2e/e.cy.ts', bytes: 100 },
  ];

  it('puts every spec in exactly one shard', () => {
    const shards = assignSpecShards(specs, 3);
    const flat = shards.flat().sort();
    assert.deepEqual(flat, specs.map((spec) => spec.path).sort());
    assert.equal(new Set(flat).size, specs.length);
  });

  it('balances shards by spec size', () => {
    const shards = assignSpecShards(specs, 3);
    const loads = shards.map((shard) =>
      shard.reduce((sum, specPath) => sum + specs.find((spec) => spec.path === specPath).bytes, 0),
    );
    assert.ok(Math.max(...loads) - Math.min(...loads) <= 100, `loads: ${loads.join(',')}`);
  });

  it('is deterministic regardless of input order', () => {
    const first = assignSpecShards(specs, 4);
    const second = assignSpecShards([...specs].reverse(), 4);
    assert.deepEqual(first, second);
  });

  it('allows an empty shard when there are fewer specs than shards', () => {
    const shards = assignSpecShards(specs.slice(0, 1), 4);
    assert.equal(shards.filter((shard) => shard.length === 0).length, 3);
  });

  it('rejects a non-positive shard total', () => {
    assert.throws(() => assignSpecShards(specs, 0), /positive integer/);
  });
});

describe('listCypressSpecs', () => {
  it('lists nested .cy.ts specs relative to the app root', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'cypress-shard-'));
    try {
      mkdirSync(path.join(root, 'cypress', 'e2e', 'nested'), { recursive: true });
      writeFileSync(path.join(root, 'cypress', 'e2e', 'b.cy.ts'), 'spec');
      writeFileSync(path.join(root, 'cypress', 'e2e', 'nested', 'a.cy.ts'), 'spec');
      writeFileSync(path.join(root, 'cypress', 'e2e', 'helper.ts'), 'not a spec');
      assert.deepEqual(listCypressSpecs(root), [
        { path: 'cypress/e2e/b.cy.ts', bytes: 4 },
        { path: 'cypress/e2e/nested/a.cy.ts', bytes: 4 },
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
