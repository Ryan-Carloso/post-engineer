/**
 * Finds every MCP tool registration in the repository, wherever it lives.
 *
 * The rules are the ones a running server cannot check on its own: whether a tool ships annotations
 * at all, whether its name says what it does, and whether its input schema can silently drop a key
 * the caller sent. Discovery is the whole monorepo, so a second MCP server is covered the day it
 * lands.
 */

import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const require = createRequire(fileURLToPath(new URL('../../../apps/web/package.json', import.meta.url)));
const ts = require('typescript');

export const SCAN_ROOTS = ['apps', 'shared'];
export const SOURCE_FILE = /\.(ts|tsx|mts|cts)$/;
export const NOT_PRODUCTION = /(^|\/)(__tests__|node_modules|dist|coverage)\/|\.test\.(ts|tsx)$|\.spec\.(ts|tsx)$|(^|\/)database\.gen\.ts$/;

/**
 * The calls that add a tool to an MCP server, with the index of each argument that matters.
 * `registerTool(name, { description, inputSchema, annotations }, handler)` takes an options object;
 * `registerActionTool(server, name, description, specs, annotations, handlers, options)` is positional.
 */
export const REGISTRATIONS = {
  registerTool: { name: 0, options: 1 },
  tool: { name: 0, options: 1 },
  registerActionTool: { name: 1, annotations: 4, plumbing: 'registerActionTool' },
};

const ANNOTATION_HINTS = [
  ['READ_ONLY', true],
  ['DESTRUCTIVE', false],
];

export function selectSources(paths) {
  return paths.filter(
    (path) =>
      SCAN_ROOTS.some((root) => path.startsWith(`${root}/`)) && SOURCE_FILE.test(path) && !NOT_PRODUCTION.test(path),
  );
}

/**
 * The name a registration passes, when it is spelled out. A helper that forwards its own parameter
 * (`registerTool(tool, ...)` in the shared plumbing) has no name of its own, and is reported as
 * plumbing rather than as a tool called after the parameter.
 */
function literalName(node) {
  if (node === undefined) return undefined;
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  return undefined;
}

/**
 * Whether the annotations expression says read-only, destructive, or cannot be told apart. The
 * surface lint guards the real values; here a source-level read is enough to catch a tool that
 * ships no annotations at all or names itself against its own hints.
 */
/** The source text of a node, or an empty string when it is not a node this file owns. */
function textOf(node, source) {
  if (node === undefined || typeof node.getText !== 'function') return '';
  return node.getText(source);
}

export function readOnlyHintOf(node, source) {
  const text = textOf(node, source);
  // { ...READ_ONLY, readOnlyHint: false } hides the real value from any reader of the source
  if (text.includes('...') && /\breadOnlyHint\b/.test(text)) {
    return { readOnly: undefined, decided: false, reason: 'spread-and-override' };
  }
  const found = ANNOTATION_HINTS.filter(([marker]) => new RegExp(`\\b${marker}`).test(text));
  if (found.length === 1) return { readOnly: found[0][1], decided: true };
  if (found.length > 1) return { readOnly: undefined, decided: false };
  return { readOnly: undefined, decided: false };
}

function propertyValue(objectLiteral, name) {
  for (const property of objectLiteral.properties) {
    if (!ts.isPropertyAssignment(property)) continue;
    const key = property.name;
    if (key !== undefined && (ts.isIdentifier(key) || ts.isStringLiteral(key)) && key.text === name) return property.initializer;
  }
  return undefined;
}

const TOOL_METHODS = new Set(['tool', 'registerTool', 'registerActionTool']);

/** The name of the call, however it is written: `server.registerTool`, `server['registerTool']`, `server.tool`. */
function calleeName(callee) {
  if (ts.isPropertyAccessExpression(callee)) return callee.name.text;
  if (ts.isIdentifier(callee)) return callee.text;
  if (ts.isElementAccessExpression(callee) && ts.isStringLiteral(callee.argumentExpression)) {
    return callee.argumentExpression.text;
  }
  return undefined;
}

/** Whether the file takes `registerActionTool` from the module that validates each action as strict. */
function importsActionTool(sourceFile) {
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement)) continue;
    const specifier = statement.moduleSpecifier;
    if (!ts.isStringLiteral(specifier) || !/action-tool(\.js)?$/.test(specifier.text)) continue;
    const bindings = statement.importClause?.namedBindings;
    if (bindings === undefined) continue;
    if (ts.isNamedImports(bindings) && bindings.elements.some((element) => (element.propertyName ?? element.name).text === 'registerActionTool')) {
      return true;
    }
  }
  return false;
}

/** Reads one source file and returns the tool registrations it makes. */
export function scanSource(file, source) {
  const text = readFileSync(file, 'utf8');
  const sourceFile = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const found = [];
  const strictPlumbing = importsActionTool(sourceFile);
  const walk = (node) => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const name = calleeName(callee);
      const layout = name !== undefined && Object.hasOwn(REGISTRATIONS, name) ? REGISTRATIONS[name] : undefined;
      if (layout !== undefined) {
        const tool = literalName(node.arguments[layout.name]);
        const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
        if (tool === undefined) {
          found.push({ file, line, kind: name, tool: '(plumbing)', plumbing: true });
        } else if (layout.options !== undefined) {
          const options = node.arguments[layout.options];
          if (options === undefined || !ts.isObjectLiteralExpression(options)) {
            found.push({ file, line, kind: name, tool, problem: 'unreadable-options' });
          } else {
            const annotationNode = propertyValue(options, 'annotations');
            const schemaNode = propertyValue(options, 'inputSchema');
            const hint = readOnlyHintOf(annotationNode, sourceFile);
            found.push({
              file,
              line,
              kind: name,
              tool,
              hasAnnotations: annotationNode !== undefined,
              readOnly: hint.readOnly,
              hintDecided: hint.decided,
              hintReason: hint.reason,
              hasInputSchema: schemaNode !== undefined,
              inputSchema: typeof schemaNode?.getText === 'function' ? schemaNode.getText(sourceFile) : undefined,
            });
          }
        } else {
          const annotationNode = node.arguments[layout.annotations];
          const hint = readOnlyHintOf(annotationNode, sourceFile);
          found.push({
            file,
            line,
            kind: name,
            tool,
            hasAnnotations: annotationNode !== undefined,
            readOnly: hint.readOnly,
            hintDecided: hint.decided,
            hintReason: hint.reason,
            hasInputSchema: false,
            strictPlumbing,
          });
        }
      }
    }
    ts.forEachChild(node, walk);
  };
  walk(sourceFile);
  return found;
}
