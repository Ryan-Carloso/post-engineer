import { describe, it, expect } from 'vitest';
import { getMcpResource, normalizeScope, resolveResource } from '../config';

describe('normalizeScope', () => {
  it('accepts the supported scopes with extra whitespace', () => {
    expect(normalizeScope('  mcp:tools   offline_access  ')).toEqual(['mcp:tools', 'offline_access']);
  });

  it('rejects a request with no scope token', () => {
    expect(normalizeScope('   ')).toBeNull();
  });

  it('rejects a request that mixes a supported and an unknown scope', () => {
    expect(normalizeScope('mcp:tools admin')).toBeNull();
  });

  it('defaults to mcp:tools when the client sends no scope', () => {
    expect(normalizeScope(null)).toEqual(['mcp:tools']);
  });
});

describe('resolveResource', () => {
  it('accepts the configured resource and the MCP endpoint URL', () => {
    expect(resolveResource(getMcpResource())).toBe(getMcpResource());
    expect(resolveResource(`${getMcpResource()}/mcp`)).toBe(getMcpResource());
  });

  it('ignores surrounding whitespace and trailing slashes', () => {
    expect(resolveResource(`  ${getMcpResource()}/mcp//  `)).toBe(getMcpResource());
  });

  it('rejects a missing resource and a near match', () => {
    expect(resolveResource(null)).toBeNull();
    expect(resolveResource(`${getMcpResource()}/mcp/extra`)).toBeNull();
    expect(resolveResource('https://evil.example')).toBeNull();
  });
});

