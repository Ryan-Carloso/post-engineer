import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { callName, chainReadsTable, stringArg } from '../cli/source-scan.mjs';

const require = createRequire(fileURLToPath(new URL('../../../apps/web/package.json', import.meta.url)));
const ts = require('typescript');

const SYNC_MARKERS = new Set(['syncSlotDispatch', 'syncSlotsDispatch']);
const DISPATCH_COLUMNS = new Set(['status', 'slot_at', 'publish_not_before']);
const SLOT_WRITING_RPCS = {
  delete_slot_if_not_last: 'slot-rpc',
  retry_failed_slot: 'slot-rpc',
  claim_publish_slot: 'slot-rpc',
  claim_next_publish_slot: 'slot-rpc',
  expire_inactive_slot: 'slot-rpc',
  expire_inactive_ready_slots: 'slot-rpc',
};

const ROW_WRITES = { insert: 'slot-insert', upsert: 'slot-insert', delete: 'slot-delete' };

function propertyName(property) {
  const name = property.name;
  return name !== undefined && (ts.isIdentifier(name) || ts.isStringLiteral(name)) ? name.text : null;
}

function unwrap(node) {
  let current = node;
  while (ts.isAsExpression(current) || ts.isParenthesizedExpression(current) || ts.isSatisfiesExpression(current)) {
    current = current.expression;
  }
  return current;
}

function mayWriteDispatchColumns(arg) {
  if (arg === undefined) return false;
  const node = unwrap(arg);
  if (!ts.isObjectLiteralExpression(node)) return true;
  return node.properties.some((property) => {
    if (ts.isSpreadAssignment(property)) return true;
    const name = propertyName(property);
    return name !== null && DISPATCH_COLUMNS.has(name);
  });
}

function callSinkKind(node, name) {
  if (name === 'rpc') return SLOT_WRITING_RPCS[stringArg(ts, node)] ?? null;
  if (!chainReadsTable(ts, node.expression, 'scheduled_posts')) return null;
  if (Object.hasOwn(ROW_WRITES, name)) return ROW_WRITES[name];
  if (name === 'update' && mayWriteDispatchColumns(node.arguments[0])) return 'slot-update';
  return null;
}

function enclosingFunction(node) {
  let current = node.parent;
  while (current !== undefined) {
    if (ts.isFunctionLike(current) && current.body !== undefined) return current;
    current = current.parent;
  }
  return null;
}

function callsSyncAfter(scope, write) {
  let synced = false;
  const writeStart = write.getStart();
  const visit = (node) => {
    if (synced) return;
    if (ts.isCallExpression(node) && SYNC_MARKERS.has(callName(ts, node)) && node.getStart() > writeStart) {
      synced = true;
      return;
    }
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(scope, visit);
  return synced;
}

function functionLabel(scope, source) {
  if (scope === null) return '(module)';
  if (scope.name !== undefined && ts.isIdentifier(scope.name)) return scope.name.text;
  const parent = scope.parent;
  if (parent !== undefined && ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) return parent.name.text;
  if (parent !== undefined && ts.isPropertyAssignment(parent)) return propertyName(parent) ?? '(anonymous)';
  return `(anonymous at line ${source.getLineAndCharacterOfPosition(scope.getStart(source)).line + 1})`;
}

export function scanSource(file, text) {
  const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const sinks = [];

  const visit = (node) => {
    if (ts.isCallExpression(node)) {
      const name = callName(ts, node);
      const sinkKind = name === null ? null : callSinkKind(node, name);
      if (sinkKind !== null) {
        const scope = enclosingFunction(node);
        sinks.push({
          file,
          kind: sinkKind,
          line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
          scope: functionLabel(scope, source),
          synced: scope !== null && callsSyncAfter(scope, node),
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);

  return { file, sinks };
}
