import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { withToolCall } from './analytics.js';
import type { McpToolResponse } from './tools-call.js';

export type ActionShape = Record<string, z.ZodType>;
export type ActionSpecs = Record<string, ActionShape>;

type ActionArgs<TShape extends ActionShape> = z.infer<z.ZodObject<TShape>>;

export type ActionHandlers<TSpecs extends ActionSpecs> = {
  [TAction in keyof TSpecs]: (args: ActionArgs<TSpecs[TAction]>) => Promise<McpToolResponse>;
};

const ACTION_FIELD = 'action';

/** Actions this tool no longer offers, each with the tool that offers it now. Naming one is answered with where to call. */
export type MovedActions = Readonly<Record<string, string>>;

export interface ActionOptions<TSpecs extends ActionSpecs> {
  unavailable?: readonly (keyof TSpecs)[];
  variants?: Partial<Record<keyof TSpecs, ActionShape>>;
  movedActions?: MovedActions;
  /**
   * Field names that mean the same thing on this tool, on top of FIELD_SYNONYMS. A tool whose ids
   * have a name of their own declares it here, so the global list stays the pairs every tool shares.
   */
  synonyms?: readonly (readonly string[])[];
}

export interface ActionRouting {
  tool?: string;
  movedActions?: MovedActions;
}

/**
 * Fields that mean the same thing under another name. An action that takes one of them
 * accepts every other name of the group, so an id read from a listing works everywhere.
 */
export const FIELD_SYNONYMS: readonly (readonly string[])[] = [['persona', 'personaId'], ['accounts', 'accountIds']];

/**
 * The one id a published or scheduled post goes by. `slotId` is the name the surface advertises;
 * `id` and `postId` are the names a caller may still hold from a listing or an older prompt.
 */
/** `postId` is not here on purpose: in this product a postId is a pipeline post, never a slot. */
export const SLOT_ID_SYNONYMS: readonly (readonly string[])[] = [['slotId', 'id']];

export interface SurfaceAction {
  name: string;
  fields: readonly string[];
  required: readonly string[];
}

export interface SurfaceTool {
  name: string;
  readOnly: boolean;
  actions: readonly SurfaceAction[];
}

const surface: SurfaceTool[] = [];

/** Every action tool registered on any server of this process, in registration order. */
export function surfaceManifest(): readonly SurfaceTool[] {
  return surface;
}

export function resetSurfaceManifest(): void {
  surface.length = 0;
}

/** Where each action of a set lives now: the answer for a tool that no longer offers them. */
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

/** The JSON Schema of a field without its prose: two fields with the same constraints accept the same values. */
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

export function actionShape(specs: ActionSpecs, routing: ActionRouting = {}): ActionShape {
  const names = Object.keys(specs);
  if (names.length === 0) throw new Error('an action tool needs at least one action');
  const moved = movedTargets(routing.movedActions);
  const onError = (issue: { input: unknown }): string => unknownActionMessage(routing.tool, issue.input, names, moved);
  const readerDefault = names.includes('list') ? 'list' : names.includes('get') ? 'get' : undefined;
  const choices = z.enum(names as [string, ...string[]], { error: onError });
  const action = names.length === 1
    ? z.enum(names as [string], { error: onError }).default(names[0])
    : readerDefault === undefined
      ? choices.describe('What to do. The description lists every action with the fields it takes.')
      : choices
          .optional()
          .describe(`What to do. The description lists every action with the fields it takes. Defaults to ${readerDefault} when omitted.`);
  const shape: ActionShape = { [ACTION_FIELD]: action };
  const firstOf = new Map<string, z.ZodType>();
  const notes = new Map<string, string[]>();
  for (const [name, spec] of Object.entries(specs)) {
    for (const [field, schema] of Object.entries(spec)) {
      if (field === ACTION_FIELD) throw new Error('an action cannot declare a field named "action"');
      const first = firstOf.get(field);
      if (first === undefined) {
        firstOf.set(field, schema);
        shape[field] = advertised(schema);
        continue;
      }
      if (constraintsOf(first) === constraintsOf(schema)) continue;
      const note = schema.description !== undefined && schema.description !== first.description
        ? schema.description
        : constraintNote(first, schema);
      if (note === undefined || note === '') continue;
      const existing = notes.get(field) ?? [];
      existing.push(`[${name}: ${note}]`);
      notes.set(field, existing);
    }
  }
  for (const [field, fieldNotes] of notes) {
    const description = [firstOf.get(field)?.description ?? '', ...fieldNotes].filter((part) => part !== '').join(' ');
    shape[field] = (shape[field] as z.ZodType).describe(description);
  }
  return shape;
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

/**
 * The line that tells a reader what each action needs. A field can be optional on its own and still
 * be required by a rule no single field can express ("a title or a first comment"); `requirements`
 * states that case, so the line says what the call really needs instead of what the schema alone knows.
 */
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

/** The field an action takes under another name, or undefined when the key is not a synonym of one of its fields. */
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
        if (owners === undefined && key === 'postId') {
          parts.push('"postId" is a pipeline post, not a slot: use slotId (posts (action: list) shows it)');
          continue;
        }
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
  /**
   * A caller that opens a read tool should not spend its first turn learning that `action` is a
   * required field: when it is omitted, list wins, then get, then the only action there is.
   */
  const fallbackAction = declared.includes('list') ? 'list' : declared.includes('get') ? 'get' : sole;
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
    for (const [key, value] of Object.entries(rest)) {
      const canonical = synonymOf(key, spec, groups);
      if (canonical === undefined) fields[key] = value;
      else if (!(canonical in rest)) fields[canonical] = value;
    }
    const parsed = schema.safeParse(fields);
    if (!parsed.success) {
      return errorResponse(`Error in ${tool} · ${action}: ${describeIssues(parsed.error.issues, action, spec, ownersOf)}`);
    }
    return withToolCall(tool, action, () => handler(parsed.data as never));
  };
}

/**
 * Registers one action tool: a flat, advertised shape that keeps every key the caller sent,
 * and a handler that accepts only the fields of the chosen action.
 */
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
  surface.push({
    name: tool,
    readOnly: annotations.readOnlyHint === true,
    actions: Object.entries(offered).map(([name, spec]) => ({
      name,
      fields: Object.keys(spec),
      required: requiredFields(spec),
    })),
  });
}
