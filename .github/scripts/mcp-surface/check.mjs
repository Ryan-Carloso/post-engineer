#!/usr/bin/env node

/**
 * The MCP tool surface contract, checked against the `tools/list` the server really returns.
 *
 * The published tools are the product's whole interface for an agent: a wrong annotation, a key
 * that is silently dropped, or a description that names an action the tool no longer has all end
 * up as a user whose agent does the wrong thing without any error. This gate reads the surface a
 * running server advertises and refuses those shapes, plus a byte budget that only goes down.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const BASELINE_PATH = '.github/scripts/mcp-surface/baseline.json';
export const SERVER_ENTRY = 'apps/mcp/dist/index.js';
export const PROBE_SCRIPT = 'scripts/surface-probe.mjs';
export const README_PATH = 'apps/mcp/README.md';

/** Fields that mean the same thing under another name: a tool advertises at most one of each group. */
export const SYNONYM_GROUPS = [
  ['persona', 'personaId'],
  ['accounts', 'accountIds'],
];

/** Write tools whose name is the verb itself, so they carry no `_write` suffix. */
export const VERB_NAMED_WRITE_TOOLS = ['publish_video'];

/** A tool description shorter than this teaches nothing about when to call the tool. */
export const MIN_DESCRIPTION_LENGTH = 60;

/** The line every multi-action tool description ends with, listing the fields of each action. */
export const REQUIRED_FIELDS_HEADING = 'Actions and their required fields:';

/** Every hint a tool must state, so nothing about the call is left to be discovered by trying. */
export const HINTS = ['readOnlyHint', 'destructiveHint', 'idempotentHint', 'openWorldHint'];

export function writesByName(name, verbNamed = VERB_NAMED_WRITE_TOOLS) {
  return name.endsWith('_write') || verbNamed.includes(name);
}

function actionsOf(tool) {
  const action = tool.inputSchema?.properties?.action;
  if (action === undefined) return [];
  if (Array.isArray(action.enum)) return action.enum;
  return [];
}

function propertiesOf(tool) {
  return tool.inputSchema?.properties ?? {};
}

export function parseBaseline(data) {
  const problems = [];
  if (typeof data !== 'object' || data === null) return { problems: [`${BASELINE_PATH} is not an object`] };
  if (typeof data.totalBytes !== 'number') problems.push(`${BASELINE_PATH}: totalBytes must be a number`);
  if (typeof data.tools !== 'object' || data.tools === null) problems.push(`${BASELINE_PATH}: tools must be an object`);
  else {
    for (const [name, bytes] of Object.entries(data.tools)) {
      if (typeof bytes !== 'number') problems.push(`${BASELINE_PATH}: tools.${name} must be a number`);
    }
  }
  return { problems, baseline: data };
}

/**
 * Every way the advertised surface breaks the contract. Pure: it reads the tools a server listed
 * and the baseline, nothing else, so the rules are testable without starting a server.
 */
export function inspect(tools, baseline, options = {}) {
  const verbNamed = options.verbNamedWriteTools ?? baseline.verbNamedWriteTools ?? VERB_NAMED_WRITE_TOOLS;
  const minDescription = options.minDescriptionLength ?? MIN_DESCRIPTION_LENGTH;
  const violations = [];
  const add = (tool, message) => violations.push({ tool, message });

  if (!Array.isArray(tools) || tools.length === 0) {
    return [{ tool: null, message: 'the server advertised no tools: nothing to check (build apps/mcp first)' }];
  }
  const known = new Map(tools.map((tool) => [tool.name, new Set(actionsOf(tool))]));

  for (const tool of tools) {
    const actions = actionsOf(tool);
    const description = typeof tool.description === 'string' ? tool.description : '';
    const annotations = tool.annotations ?? {};

    if (typeof annotations.readOnlyHint !== 'boolean') {
      add(tool.name, 'advertises no readOnlyHint: an agent cannot tell whether the call changes the account');
    } else if (annotations.destructiveHint !== !annotations.readOnlyHint) {
      add(tool.name, `destructiveHint is ${String(annotations.destructiveHint)} but readOnlyHint is ${String(annotations.readOnlyHint)}: they must be opposites`);
    }
    if (annotations.readOnlyHint === true && writesByName(tool.name, verbNamed)) {
      add(tool.name, 'is named after a write but advertises readOnlyHint: rename it to the bare noun');
    }
    if (annotations.readOnlyHint === false && !writesByName(tool.name, verbNamed)) {
      add(tool.name, 'writes but its name does not say so: end it with _write, or add it to verbNamedWriteTools in the baseline');
    }
    if (typeof annotations.title !== 'string' || annotations.title.trim() === '') {
      add(tool.name, 'has no annotations.title: clients show the raw name instead of a sentence');
    }
    for (const hint of HINTS) {
      if (typeof annotations[hint] !== 'boolean') {
        add(tool.name, `does not declare ${hint}: an agent cannot tell that property of the call without trying it`);
      }
    }
    if (description.length < minDescription) {
      add(tool.name, `description is ${description.length} characters (minimum ${minDescription}): say what the tool is for and when to call it`);
    }
    if (description !== '' && !description.endsWith('.')) {
      add(tool.name, 'description does not end with a period: the last sentence runs into the next field');
    }

    if (actions.length === 0) {
      add(tool.name, 'advertises no action enum: a caller cannot know what to pass');
    } else if (actions.length > 1 && !description.includes(REQUIRED_FIELDS_HEADING)) {
      add(tool.name, `offers ${actions.length} actions but its description has no "${REQUIRED_FIELDS_HEADING}" line: the required fields per action are then invisible`);
    }

    for (const [field, schema] of Object.entries(propertiesOf(tool))) {
      if (field === 'action') continue;
      if (typeof schema?.description !== 'string' || schema.description.trim() === '') {
        add(tool.name, `advertises "${field}" without a description: the caller has to guess what it means`);
      }
    }

    for (const group of SYNONYM_GROUPS) {
      const advertised = group.filter((name) => name in propertiesOf(tool));
      if (advertised.length > 1) {
        add(tool.name, `advertises ${advertised.join(' and ')}: they are the same field under two names, keep only ${advertised[0]} and accept the other as an alias`);
      }
    }

    for (const [field, schema] of [...Object.entries(propertiesOf(tool)), ['(description)', { description }]]) {
      const text = schema?.description ?? '';
      for (const violation of pointerViolations(text, field, known)) add(tool.name, violation);
    }
  }

  if (baseline.totalBytes !== undefined) {
    const measured = measuredBytes(tools);
    for (const [name, bytes] of Object.entries(measured.perTool)) {
      const allowed = baseline.tools?.[name];
      if (allowed === undefined) add(name, `is new: it adds ${bytes} bytes to the listing, so raise totalBytes and add it to tools in ${BASELINE_PATH}`);
      else if (bytes > allowed) add(name, `grew to ${bytes} bytes from ${allowed}: the listing is paid for by every conversation`);
    }
    for (const name of Object.keys(baseline.tools ?? {})) {
      if (!(name in measured.perTool)) add(name, `is in ${BASELINE_PATH} but the server no longer offers it: delete the entry`);
    }
    if (measured.total > baseline.totalBytes) {
      add(null, `the whole listing is ${measured.total} bytes, over the ${baseline.totalBytes} in ${BASELINE_PATH} (+${measured.total - baseline.totalBytes}): trim it, or raise the budget on purpose in the same change`);
    }
  }

  return violations;
}

/**
 * The README table is the human-facing copy of the surface: a tool it does not list, or an action it
 * lists that the tool does not take, sends a reader to a call that fails. Read from the real surface.
 */
export function docsViolations(tools, readme) {
  const violations = [];
  const lines = readme.split('\n');
  const header = lines.findIndex((line) => line.startsWith('| Tool | Actions |'));
  if (header === -1) {
    return [{ tool: null, message: `the tools table is gone from ${README_PATH}: nothing documents the surface` }];
  }
  const rows = new Map();
  for (const line of lines.slice(header + 2)) {
    if (!line.startsWith('|')) break;
    const cells = line.split('|');
    const name = cells[1]?.match(/`([a-z][a-z0-9_]*)`/)?.[1];
    if (name === undefined) continue;
    const actions = [...(cells[2] ?? '').matchAll(/`([a-z][a-z0-9_]*)`/g)].map((match) => match[1]);
    rows.set(name, actions);
  }
  for (const tool of tools) {
    const actions = actionsOf(tool);
    const documented = rows.get(tool.name);
    if (documented === undefined) {
      violations.push({ tool: tool.name, message: `is not in the table of ${README_PATH}: a reader cannot find it` });
      continue;
    }
    const missing = actions.filter((action) => !documented.includes(action));
    const invented = documented.filter((action) => !actions.includes(action));
    if (missing.length > 0) violations.push({ tool: tool.name, message: `${README_PATH} does not list ${missing.join(', ')}` });
    if (invented.length > 0) violations.push({ tool: tool.name, message: `${README_PATH} lists ${invented.join(', ')}, which the tool does not take` });
  }
  for (const name of rows.keys()) {
    if (!tools.some((tool) => tool.name === name)) violations.push({ tool: name, message: `has a row in ${README_PATH} but the server does not offer it` });
  }
  return violations;
}

/** The action names a pointer lists: "a", "a or b", "a, b or c". */
function actionsIn(listText) {
  return listText
    .split(/,|\bor\b|\band\b/g)
    .map((part) => part.trim().replace(/`/g, ''))
    .filter((part) => /^[a-z][a-z0-9_]*$/.test(part));
}

/**
 * Every pointer in a description must land somewhere real, and must be written so it can be checked.
 * A bare `<tool> <action>` reads the same but hides which action belongs to which tool: "scripts list,
 * create or next" sent readers to actions scripts no longer had, and nothing caught it.
 */
export function pointerViolations(text, field, known) {
  const violations = [];
  for (const match of text.matchAll(/([a-z][a-z0-9_]*) \(action: ([^)]*)\)/g)) {
    const [, target, list] = match;
    const actions = actionsIn(list);
    if (!known.has(target)) {
      violations.push(`${field} points at ${target}, which the server does not offer`);
      continue;
    }
    for (const action of actions) {
      if (!known.get(target).has(action)) {
        violations.push(`${field} points at ${target} (action: ${action}), which ${target} does not offer (it offers ${[...known.get(target)].join(', ')})`);
      }
    }
  }
  for (const [target, actions] of known) {
    for (const action of actions) {
      const bare = new RegExp(`\\b${target} ${action}\\b`);
      if (bare.test(text)) {
        violations.push(`${field} writes "${target} ${action}" as prose: write ${target} (action: ${action}) so the pointer can be checked`);
      }
    }
  }
  return violations;
}

/**
 * The required-fields line is what a reader plans the call with. Compare it with the manifest the
 * server builds its validation from, so a field the handler refuses can never be missing from it.
 */
export function requiredLineViolations(tools, manifest) {
  const violations = [];
  const byTool = new Map((manifest ?? []).map((tool) => [tool.name, tool]));
  for (const tool of tools) {
    const entry = byTool.get(tool.name);
    if (entry === undefined || entry.actions.length < 2) continue;
    const line = typeof tool.description === 'string' ? tool.description.split(REQUIRED_FIELDS_HEADING)[1] : undefined;
    if (line === undefined) continue;
    const stated = new Map();
    for (const part of line.trim().replace(/\.$/, '').split(';')) {
      const match = part.trim().match(/^([a-z][a-z0-9_]*) \((.*)\)$/);
      if (match !== null) stated.set(match[1], match[2]);
    }
    for (const action of entry.actions) {
      const text = stated.get(action.name);
      if (text === undefined) {
        violations.push({ tool: tool.name, message: `the required-fields line does not mention ${action.name}` });
        continue;
      }
      const missing = action.required.filter((field) => !new RegExp(`\\b${field}\\b`).test(text));
      if (missing.length > 0) {
        violations.push({ tool: tool.name, message: `the required-fields line says ${action.name} (${text}) but the call needs ${missing.join(', ')}` });
      }
    }
  }
  return violations;
}

export function measuredBytes(tools) {
  const perTool = Object.fromEntries(tools.map((tool) => [tool.name, Buffer.byteLength(JSON.stringify(tool), 'utf8')]));
  const total = Buffer.byteLength(JSON.stringify({ tools }), 'utf8');
  return { total, perTool };
}

export function probeViolations(probes, unknownKey) {
  const violations = [];
  for (const probe of probes) {
    if (probe.isError !== true) {
      violations.push({ tool: probe.tool, message: `accepted "${unknownKey}" without an error: the call would be silently ignored` });
      continue;
    }
    if (!probe.text.includes(unknownKey)) {
      violations.push({ tool: probe.tool, message: `refused "${unknownKey}" without naming it: the caller cannot tell which field was wrong` });
    }
  }
  return violations;
}

export function formatViolations(violations) {
  return violations
    .map((violation) => `  ${violation.tool === null ? '(surface)' : violation.tool}: ${violation.message}`)
    .join('\n');
}

/** Reads the surface a running server advertises, through the probe that lives next to the server. */
export function readSurface(root) {
  const stdout = execFileSync(process.execPath, [PROBE_SCRIPT], {
    cwd: join(root, 'apps', 'mcp'),
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  const parsed = JSON.parse(stdout);
  if (!Array.isArray(parsed.tools)) throw new Error(`${PROBE_SCRIPT} printed no tools array`);
  return parsed;
}

export async function run(root) {
  const entry = join(root, SERVER_ENTRY);
  if (!existsSync(entry)) {
    return { violations: [{ tool: null, message: `${SERVER_ENTRY} is missing: build apps/mcp before running this check` }], tools: [] };
  }
  const raw = JSON.parse(readFileSync(join(root, BASELINE_PATH), 'utf8'));
  const { problems, baseline } = parseBaseline(raw);
  if (problems.length > 0) {
    return { violations: problems.map((message) => ({ tool: null, message })), tools: [] };
  }
  const surface = readSurface(root);
  const docs = readFileSync(join(root, README_PATH), 'utf8');
  const violations = [
    ...inspect(surface.tools, baseline),
    ...probeViolations(surface.probes, surface.unknownKey),
    ...docsViolations(surface.tools, docs),
    ...requiredLineViolations(surface.tools, surface.manifest),
  ];
  return { violations, tools: surface.tools };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  const { violations, tools } = await run(root);
  const sizes = measuredBytes(tools);
  if (violations.length > 0) {
    console.error(`mcp-surface: ${violations.length} problem(s) in the advertised surface\n${formatViolations(violations)}`);
    process.exit(1);
  }
  console.log(`mcp-surface: ok — ${tools.length} tools, ${sizes.total} bytes`);
}
