import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { withToolCall } from './analytics.js';
import { getErrorMessage, sanitizeEngineError } from './errors.js';
import type { McpToolResponse } from './tools-call.js';

export type ActionShape = Record<string, z.ZodType>;
export type ActionSpecs = Record<string, ActionShape>;

type ActionArgs<TShape extends ActionShape> = z.infer<z.ZodObject<TShape>>;

export type ActionHandlers<TSpecs extends ActionSpecs> = {
  [TAction in keyof TSpecs]: (args: ActionArgs<TSpecs[TAction]>) => Promise<McpToolResponse>;
};

const ACTION_FIELD = 'action';

export type MovedActions = Readonly<Record<string, string>>;

export interface ActionOptions<TSpecs extends ActionSpecs> {
  unavailable?: readonly (keyof TSpecs)[];
  variants?: Partial<Record<keyof TSpecs, ActionShape>>;
  movedActions?: MovedActions;
  synonyms?: readonly (readonly string[])[];
}

export interface ActionRouting {
  tool?: string;
  movedActions?: MovedActions;
}

const FIELD_SYNONYMS: readonly (readonly string[])[] = [['persona', 'personaId'], ['accounts', 'accountIds']];

export const SLOT_ID_SYNONYMS: readonly (readonly string[])[] = [['postId', 'slotId', 'id']];

interface SurfaceAction {
  name: string;
  fields: readonly string[];
  required: readonly string[];
}

export interface SurfaceTool {
  name: string;
  readOnly: boolean;
  actions: readonly SurfaceAction[];
}

const surfaceByServer = new WeakMap<McpServer, SurfaceTool[]>();

export function surfaceManifest(server: McpServer): readonly SurfaceTool[] {
  return surfaceByServer.get(server) ?? [];
}

export function movedTo(tool: string, actions: Record<string, unknown>): MovedActions {
  return Object.fromEntries(Object.keys(actions).map((action) => [action, tool]));
}

export function offeredSpecs<TSpecs extends ActionSpecs>(specs: TSpecs, options: ActionOptions<TSpecs> = {}): ActionSpecs {
  const unavailable: readonly PropertyKey[] = options.unavailable ?? [];
  return Object.fromEntries(
    Object.entries(specs)
      .filter(([action]) => !unavailable.includes(action))
      .map(([action, shape]): [string, ActionShape] => [action, options.variants?.[action] ?? shape]),
  );
}

function advertised(schema: z.ZodType): z.ZodType {
  if (!(schema instanceof z.ZodDefault)) return schema.optional();
  const optional = z.optional(schema.unwrap());
  return schema.description === undefined ? optional : optional.describe(schema.description);
}

const constraintCache = new WeakMap<z.ZodType, string>();

function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortValue);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .filter(([key]) => key !== '$schema' && key !== 'description')
      .sort(([first], [second]) => first.localeCompare(second))
      .map(([key, inner]) => [key, sortValue(inner)]),
  );
}

function constraintsOf(schema: z.ZodType): string {
  const cached = constraintCache.get(schema);
  if (cached !== undefined) return cached;
  const text = JSON.stringify(sortValue(z.toJSONSchema(schema)));
  constraintCache.set(schema, text);
  return text;
}

function constraintNote(first: z.ZodType, other: z.ZodType): string {
  const before = sortValue(z.toJSONSchema(first)) as Record<string, unknown>;
  const after = sortValue(z.toJSONSchema(other)) as Record<string, unknown>;
  return Object.entries(after)
    .filter(([key, value]) => key !== '$schema' && key !== 'description' && JSON.stringify(value) !== JSON.stringify(before[key]))
    .map(([key, value]) => `${key} ${JSON.stringify(value)}`)
    .join(', ');
}

function movedTargets(movedActions: MovedActions | undefined): Map<string, string> {
  return new Map(Object.entries(movedActions ?? {}));
}

function unknownActionMessage(tool: string | undefined, action: unknown, declared: readonly string[], moved: ReadonlyMap<string, string>): string {
  if (action === undefined || action === null) {
    return `action is required. Actions of ${tool ?? 'this tool'}: ${declared.join(', ')}. Start with ${declared[0]}.`;
  }
  const shown = typeof action === 'string' ? `"${action}"` : JSON.stringify(action) ?? 'none';
  const target = typeof action === 'string' ? moved.get(action) : undefined;
  if (target === undefined) return `Unknown action ${shown}. Actions of ${tool ?? 'this tool'}: ${declared.join(', ')}.`;
  return `Unknown action ${shown}. It moved: call ${target} with action ${action}.`;
}

function readerFallback(names: readonly string[]): string | undefined {
  if (names.includes('list')) return 'list';
  if (names.includes('get')) return 'get';
  return undefined;
}

function actionField(
  names: readonly string[],
  choices: z.ZodType,
  readerDefault: string | undefined,
  onError: (issue: { input: unknown }) => string,
): z.ZodType {
  if (names.length === 1) return z.enum(names as [string], { error: onError }).default(names[0]);
  const described = 'What to do. The description lists every action with the fields it takes.';
  if (readerDefault === undefined) return choices.describe(described);
  return choices.optional().describe(`${described} Defaults to ${readerDefault} when omitted.`);
}

export function actionShape(specs: ActionSpecs, routing: ActionRouting = {}): ActionShape {
  const names = Object.keys(specs);
  if (names.length === 0) throw new Error('an action tool needs at least one action');
  const moved = movedTargets(routing.movedActions);
  const onError = (issue: { input: unknown }): string => unknownActionMessage(routing.tool, issue.input, names, moved);
  const readerDefault = readerFallback(names);
  const choices = z.enum(names as [string, ...string[]], { error: onError });
  const shape: ActionShape = { [ACTION_FIELD]: actionField(names, choices, readerDefault, onError) };
  mergeFieldSchemas(specs, shape);
  return shape;
}

function noteOf(first: z.ZodType, other: z.ZodType): string {
  if (other.description !== undefined && other.description !== first.description) return other.description;
  return constraintNote(first, other);
}

function collectNote(
  firstOf: Map<string, z.ZodType>,
  notes: Map<string, string[]>,
  name: string,
  field: string,
  schema: z.ZodType,
): void {
  const first = firstOf.get(field);
  if (first === undefined) {
    firstOf.set(field, schema);
    return;
  }
  if (constraintsOf(first) === constraintsOf(schema)) return;
  const note = noteOf(first, schema);
  if (note === '') return;
  notes.set(field, [...(notes.get(field) ?? []), `[${name}: ${note}]`]);
}

function mergeFieldSchemas(specs: ActionSpecs, shape: ActionShape): void {
  const firstOf = new Map<string, z.ZodType>();
  const notes = new Map<string, string[]>();
  for (const [name, spec] of Object.entries(specs)) {
    for (const [field, schema] of Object.entries(spec)) {
      if (field === ACTION_FIELD) throw new Error('an action cannot declare a field named "action"');
      collectNote(firstOf, notes, name, field, schema);
      if (!(field in shape)) shape[field] = advertised(schema);
    }
  }
  for (const [field, fieldNotes] of notes) {
    const description = [firstOf.get(field)?.description ?? '', ...fieldNotes].filter((part) => part !== '').join(' ');
    shape[field] = (shape[field] as z.ZodType).describe(description);
  }
}

function requiredFields(spec: ActionShape): string[] {
  return Object.entries(spec)
    .filter(([, schema]) => !schema.safeParse(undefined).success)
    .map(([field]) => field);
}

function fieldsLine(action: string, spec: ActionShape): string {
  const required = requiredFields(spec);
  const optional = Object.keys(spec).filter((field) => !required.includes(field));
  const clauses: string[] = [];
  if (required.length > 0) clauses.push(`${required.join(', ')} (required)`);
  if (optional.length > 0) clauses.push(`${optional.join(', ')} (optional)`);
  return `Fields of ${action}: ${clauses.length === 0 ? 'none' : clauses.join('; ')}.`;
}

export function actionDescription(base: string, specs: ActionSpecs, requirements: Readonly<Record<string, string>> = {}): string {
  const lines = Object.entries(specs).map(([action, spec]) => {
    const stated = requirements[action];
    if (stated !== undefined) return `${action} (${stated})`;
    const required = requiredFields(spec);
    return required.length === 0 ? `${action} (no required fields)` : `${action} (${required.join(', ')})`;
  });
  return `${base}\nActions and their required fields: ${lines.join('; ')}.`;
}

function errorResponse(message: string): McpToolResponse {
  return { content: [{ type: 'text', text: message }], isError: true };
}

function synonymOf(key: string, spec: ActionShape, groups: readonly (readonly string[])[]): string | undefined {
  for (const group of groups) {
    if (!group.includes(key)) continue;
    const canonical = group.find((name) => name in spec);
    if (canonical !== undefined && canonical !== key) return canonical;
  }
  return undefined;
}

function describeIssues(issues: readonly z.core.$ZodIssue[], action: string, spec: ActionShape, ownersOf: ReadonlyMap<string, readonly string[]>): string {
  const parts: string[] = [];
  for (const issue of issues) {
    if (issue.code === 'unrecognized_keys') {
      for (const key of issue.keys) {
        const owners = ownersOf.get(key);
        parts.push(
          owners === undefined
            ? `"${key}" is not a field of this tool`
            : `"${key}" is not a field of ${action}; it belongs to ${owners.join(', ')}`,
        );
      }
      continue;
    }
    parts.push(`${issue.path.map(String).join('.') || '(input)'}: ${issue.message}`);
  }
  return `${parts.join('; ')}. ${fieldsLine(action, spec)}`;
}

function absorbField(
  fields: Record<string, unknown>,
  seenCanonical: Map<string, { key: string; value: unknown }>,
  key: string,
  value: unknown,
  spec: ActionShape,
  groups: readonly (readonly string[])[],
  rest: Record<string, unknown>,
): string | null {
  const canonical = synonymOf(key, spec, groups);
  const resolved = canonical ?? key;
  const previous = seenCanonical.get(resolved);
  const conflict = previous === undefined ? null : synonymConflict(previous, key, value);
  if (previous === undefined) seenCanonical.set(resolved, { key, value });
  if (canonical === undefined) fields[key] = value;
  else if (!(canonical in rest)) fields[canonical] = value;
  return conflict;
}

function synonymConflict(
  previous: { key: string; value: unknown },
  key: string,
  value: unknown,
): string | null {
  if (previous.key === key || previous.value === value) return null;
  if (JSON.stringify(previous.value) === JSON.stringify(value)) return null;
  return `"${previous.key}" and "${key}" name the same field but carry different values`;
}

function namedFailure(tool: string, action: string, response: McpToolResponse): McpToolResponse {
  const [first, ...others] = response.content;
  if (response.isError !== true || first?.type !== 'text') return response;
  if (first.text.startsWith('Error in ') || first.text.startsWith('{')) return response;
  return { ...response, content: [{ ...first, text: `Error in ${tool} · ${action}: ${first.text}` }, ...others] };
}

export function byAction<TSpecs extends ActionSpecs>(
  handlers: ActionHandlers<TSpecs>,
  allSpecs: TSpecs,
  tool: string,
  options: ActionOptions<TSpecs> = {},
): (args: Record<string, unknown>) => Promise<McpToolResponse> {
  const unavailable: readonly string[] = (options.unavailable ?? []).map(String);
  const specs = offeredSpecs(allSpecs, options);
  const declared = Object.keys(specs);
  const implemented = Object.keys(handlers);
  const missing = declared.filter((action) => !implemented.includes(action));
  const extra = implemented.filter((action) => !declared.includes(action) && !unavailable.includes(action));
  if (missing.length > 0 || extra.length > 0) {
    throw new Error(`${tool}: handlers and specs differ (missing handlers: ${missing.join(', ') || 'none'}; handlers without a spec: ${extra.join(', ') || 'none'})`);
  }
  const groups = [...FIELD_SYNONYMS, ...(options.synonyms ?? [])];
  for (const [name, spec] of Object.entries(specs)) {
    for (const group of groups) {
      const declaredNames = group.filter((field) => field in spec);
      if (declaredNames.length > 1) {
        throw new Error(`${tool} · ${name}: declares ${declaredNames.join(' and ')}, which are two names for one field; keep one and let the other be an alias`);
      }
    }
  }
  const schemas = new Map(declared.map((action) => [action, z.object(specs[action]).strict()]));
  const handlerOf = new Map<string, (args: never) => Promise<McpToolResponse>>(
    declared.map((action) => [action, handlers[action as keyof TSpecs] as (args: never) => Promise<McpToolResponse>]),
  );
  const moved = movedTargets(options.movedActions);
  const sole = declared.length === 1 ? declared[0] : undefined;
  const fallbackAction = readerFallback(declared) ?? sole;
  const ownersOf = new Map<string, string[]>();
  for (const [action, spec] of Object.entries(specs)) {
    for (const field of Object.keys(spec)) ownersOf.set(field, [...(ownersOf.get(field) ?? []), action]);
  }

  return async (args: Record<string, unknown>): Promise<McpToolResponse> => {
    const { [ACTION_FIELD]: requested, ...rest } = args;
    const action = requested === undefined ? fallbackAction : requested;
    const schema = typeof action === 'string' ? schemas.get(action) : undefined;
    const handler = typeof action === 'string' ? handlerOf.get(action) : undefined;
    if (typeof action !== 'string' || schema === undefined || handler === undefined) {
      return errorResponse(`Error in ${tool}: ${unknownActionMessage(tool, action, declared, moved)}`);
    }
    const spec = specs[action];
    const fields: Record<string, unknown> = {};
    const conflicts: string[] = [];
    const seenCanonical = new Map<string, { key: string; value: unknown }>();
    for (const [key, value] of Object.entries(rest)) {
      const conflict = absorbField(fields, seenCanonical, key, value, spec, groups, rest);
      if (conflict !== null) conflicts.push(conflict);
    }
    if (conflicts.length > 0) {
      return errorResponse(`Error in ${tool} · ${action}: ${conflicts[0]}. Send only one of them.`);
    }
    const parsed = schema.safeParse(fields);
    if (!parsed.success) {
      return errorResponse(`Error in ${tool} · ${action}: ${describeIssues(parsed.error.issues, action, spec, ownersOf)}`);
    }
    try {
      return namedFailure(tool, action, await withToolCall(tool, action, () => handler(parsed.data as never)));
    } catch (error) {
      return errorResponse(
        `Error in ${tool} · ${action}: ${sanitizeEngineError(getErrorMessage(error))}`,
      );
    }
  };
}

export function registerActionTool<TSpecs extends ActionSpecs>(
  server: McpServer,
  tool: string,
  description: string,
  specs: TSpecs,
  annotations: ToolAnnotations,
  handlers: ActionHandlers<TSpecs>,
  options: ActionOptions<TSpecs> = {},
): void {
  const offered = offeredSpecs(specs, options);
  server.registerTool(
    tool,
    {
      description,
      inputSchema: z.looseObject(actionShape(offered, { tool, movedActions: options.movedActions })),
      annotations,
    },
    byAction(handlers, specs, tool, options),
  );
  const surface = surfaceByServer.get(server) ?? [];
  surface.push({
    name: tool,
    readOnly: annotations.readOnlyHint === true,
    actions: Object.entries(offered).map(([name, spec]) => ({
      name,
      fields: Object.keys(spec),
      required: requiredFields(spec),
    })),
  });
  surfaceByServer.set(server, surface);
}
