#!/usr/bin/env node

/**
 * Every MCP tool in the repository, wherever it ships, must tell an agent the truth before the call:
 * what it can change, and that a key it does not take is refused instead of dropped.
 *
 * The mcp-surface lint proves that against a running server, for apps/mcp. This one is the source
 * level half and covers any app: it finds every `registerTool` / `registerActionTool` in the tree,
 * so a second MCP server cannot ship without the same contract.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanSource, selectSources } from './scan.mjs';

export const ALLOWLIST_PATH = '.github/scripts/mcp-tool-guard/allowlist.json';
export const TOOL_NAME = /^[a-z][a-z0-9_]*$/;
export const VERB_NAMED_WRITE_TOOLS = ['publish_video'];
export const MIN_TOOL_NAME_LENGTH = 3;
export const MIN_REASON_LENGTH = 20;

/**
 * Schemas that refuse a key they do not declare, on their own. `looseObject` is not one of them: it
 * lets every unknown key through, which is the bug this gate exists for. The action tools pass keys
 * through on purpose and answer them in the handler, so they are held to the stricter rule below.
 */
export const STRICT_SCHEMA = /strictObject|\.strict\(\)/;

/** The one module allowed to build a tool schema that passes keys through, and prove it rejects them. */
export const STRICT_PLUMBING = 'apps/mcp/src/action-tool.ts';
export const STRICT_PLUMBING_MARKER = 'z.object(specs[action]).strict()';

export function writesByName(name, verbNamed = VERB_NAMED_WRITE_TOOLS) {
  return name.endsWith('_write') || verbNamed.includes(name);
}

export function parseAllowlist(data) {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return { problems: [`${ALLOWLIST_PATH} must be an object`] };
  const entries = data.entries ?? [];
  if (!Array.isArray(entries)) return { problems: [`${ALLOWLIST_PATH}: entries must be an array`] };
  const problems = [];
  for (const [index, entry] of entries.entries()) {
    if (typeof entry?.tool !== 'string' || entry.tool === '') problems.push(`${ALLOWLIST_PATH}: entries[${index}].tool must be a non-empty string`);
    if (typeof entry?.reason !== 'string' || entry.reason.length < MIN_REASON_LENGTH) {
      problems.push(`${ALLOWLIST_PATH}: entries[${index}].reason must say why, in at least ${MIN_REASON_LENGTH} characters`);
    }
  }
  return { problems, entries };
}

function toolNameViolations(finding) {
  const violations = [];
  const { tool } = finding;
  if (tool === '(computed)') {
    violations.push('the tool name is not a literal, so this gate cannot read it: pass a string literal');
    return violations;
  }
  if (!TOOL_NAME.test(tool)) violations.push(`"${tool}" is not lowercase snake_case`);
  if (tool.length < MIN_TOOL_NAME_LENGTH) violations.push(`"${tool}" is shorter than ${MIN_TOOL_NAME_LENGTH} characters`);
  return violations;
}

/** Every way a registration breaks the contract. Pure over what the scan found. */
export function inspect(findings, allowlist, options = {}) {
  const verbNamed = options.verbNamedWriteTools ?? VERB_NAMED_WRITE_TOOLS;
  const allowed = new Set((allowlist.entries ?? []).map((entry) => entry.tool));
  const violations = [];
  const add = (finding, message) => violations.push({ file: finding.file, line: finding.line, tool: finding.tool, message });

  for (const finding of findings) {
    if (finding.plumbing === true) continue;
    if (finding.problem === 'unreadable-options') {
      add(finding, `${finding.kind} was called without an options object literal: the annotations and the schema cannot be read, so this gate cannot prove anything about it`);
      continue;
    }
    if (allowed.has(finding.tool)) continue;

    for (const message of toolNameViolations(finding)) add(finding, message);
    if (!finding.hasAnnotations) {
      add(finding, 'registers no annotations: an agent cannot tell whether the call changes the account (readOnlyHint) or is safe to repeat (idempotentHint)');
      continue;
    }
    if (finding.hintDecided !== true) {
      add(
        finding,
        finding.hintReason === 'spread-and-override'
          ? 'spreads one annotation set and overrides readOnlyHint in the same object: pass the constant that already says it, so the intent is readable'
          : 'the annotations expression names neither READ_ONLY nor DESTRUCTIVE, so the read/write intent cannot be read from the source: use the shared constants',
      );
      continue;
    }
    if (finding.readOnly === true && writesByName(finding.tool, verbNamed)) {
      add(finding, 'is annotated read-only but named after a write: rename it to the bare noun');
    }
    if (finding.readOnly === false && !writesByName(finding.tool, verbNamed)) {
      add(finding, 'writes but its name does not say so: end it with _write, or add it to verbNamedWriteTools');
    }
    if (finding.hasInputSchema && finding.inputSchema !== undefined && !STRICT_SCHEMA.test(finding.inputSchema)) {
      add(finding, 'inputSchema is not strictObject or .strict(): a key the caller sends is stripped without an error, so a typo answers as if it worked');
    }
  }

  for (const finding of findings) {
    if (finding.kind !== 'registerActionTool' || finding.plumbing === true) continue;
    if (finding.strictPlumbing !== true) {
      add(finding, `${finding.kind} builds the tool schema itself: import it from ${STRICT_PLUMBING}, which validates each action with ${STRICT_PLUMBING_MARKER} so a key the tool does not take is refused instead of stripped`);
    }
  }

  for (const entry of allowlist.entries ?? []) {
    if (!findings.some((finding) => finding.plumbing !== true && finding.tool === entry.tool)) {
      violations.push({ file: ALLOWLIST_PATH, line: 1, tool: entry.tool, message: 'is allowlisted but no registration uses it now: delete the entry' });
    }
  }

  return violations;
}

export function formatViolations(violations) {
  return violations.map((violation) => `  ${violation.file}:${violation.line} ${violation.tool}: ${violation.message}`).join('\n');
}

export function trackedFiles(root) {
  return execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' })
    .split('\n')
    .filter((path) => path !== '');
}

export function run(root) {
  const raw = JSON.parse(readFileSync(join(root, ALLOWLIST_PATH), 'utf8'));
  const { problems, entries } = parseAllowlist(raw);
  const files = selectSources(trackedFiles(root));
  const findings = files.flatMap((path) =>
    scanSource(join(root, path), path).map((finding) => ({ ...finding, file: path })),
  );
  const violations = problems.map((message) => ({ file: ALLOWLIST_PATH, line: 1, tool: '(allowlist)', message }));
  const plumbing = readFileSync(join(root, STRICT_PLUMBING), 'utf8');
  if (!plumbing.includes(STRICT_PLUMBING_MARKER)) {
    violations.push({
      file: STRICT_PLUMBING,
      line: 1,
      tool: '(plumbing)',
      message: `no longer validates each action with ${STRICT_PLUMBING_MARKER}: every tool built through it would strip the keys it does not take`,
    });
  }
  const tools = findings.filter((finding) => finding.plumbing !== true);
  if (tools.length === 0) {
    const plumbing = findings.length;
    violations.push({
      file: '.',
      line: 1,
      tool: '(discovery)',
      message: `found no named MCP tool in ${files.length} scanned source file(s) (${plumbing} helper call(s) forward a name instead): the discovery is broken, not the repository`,
    });
    return { findings, tools, violations };
  }
  return { findings, tools, violations: [...violations, ...inspect(findings, { entries })] };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  const { findings, tools, violations } = run(root);
  if (violations.length > 0) {
    console.error(`mcp-tool-guard: ${violations.length} problem(s) in ${tools.length} tool registration(s)\n${formatViolations(violations)}`);
    process.exit(1);
  }
  const forwarded = findings.length - tools.length;
  console.log(`mcp-tool-guard: ok — ${tools.length} tool registration(s) across the repository${forwarded > 0 ? `, ${forwarded} helper call(s) forwarding a name` : ''}`);
}
