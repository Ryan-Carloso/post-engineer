import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { callName, chainReadsTable, importsOf, stringArg } from '../cli/source-scan.mjs';

const require = createRequire(fileURLToPath(new URL('../../../apps/web/package.json', import.meta.url)));
const ts = require('typescript');

const SYNC_MARKERS = new Set(['syncMediaExpiry', 'syncSlotMediaExpiry', 'syncUploadExpiry']);
const TABLE_WRITES = new Set(['insert', 'update', 'upsert']);
const UPLOAD_STORE_WRITES = new Set(['insertUpload', 'updateUpload']);
const PATCH_ARGUMENT = { insertUpload: 0, updateUpload: 2 };
const EXPIRY_RPCS = { retain_slot_media: 'retain-slot-media-rpc', retry_failed_slot: 'retry-failed-slot-rpc' };

function propertyName(property) {
  const name = property.name;
  return name !== undefined && (ts.isIdentifier(name) || ts.isStringLiteral(name)) ? name.text : null;
}

function setsColumn(node, column) {
  if (node === undefined) return false;
  if (!ts.isObjectLiteralExpression(node)) return true;
  return node.properties.some((property) => {
    if (ts.isSpreadAssignment(property)) return true;
    if (!ts.isPropertyAssignment(property) || propertyName(property) !== column) return false;
    return property.initializer.kind !== ts.SyntaxKind.NullKeyword;
  });
}

function patchArgument(node, name) {
  return node.arguments[UPLOAD_STORE_WRITES.has(name) ? PATCH_ARGUMENT[name] : 0];
}

function writesUploadExpiry(node, name) {
  const writesUploads = UPLOAD_STORE_WRITES.has(name) || (TABLE_WRITES.has(name) && chainReadsTable(ts, node.expression, 'video_uploads'));
  return writesUploads && setsColumn(patchArgument(node, name), 'expires_at');
}

function writesSlotExpiry(node, name) {
  return (
    TABLE_WRITES.has(name) &&
    chainReadsTable(ts, node.expression, 'scheduled_posts') &&
    setsColumn(node.arguments[0], 'media_expires_at')
  );
}

function assignsSlotExpiry(node) {
  return (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
    ts.isPropertyAccessExpression(node.left) &&
    node.left.name.text === 'media_expires_at' &&
    node.right.kind !== ts.SyntaxKind.NullKeyword
  );
}

function assignsUploadExpiry(node) {
  return (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
    ts.isPropertyAccessExpression(node.left) &&
    node.left.name.text === 'expires_at' &&
    node.right.kind !== ts.SyntaxKind.NullKeyword
  );
}

function callSinkKind(node, name) {
  if (name === 'rpc') return EXPIRY_RPCS[stringArg(ts, node)] ?? null;
  if (writesUploadExpiry(node, name)) return 'video-upload-expires-at';
  if (writesSlotExpiry(node, name)) return 'slot-media-expires-at';
  return null;
}

export function scanSource(file, text) {
  const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const sinks = [];
  let validated = false;
  const addSink = (sinkKind, node) =>
    sinks.push({ file, kind: sinkKind, line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1 });

  const visit = (node) => {
    if (ts.isCallExpression(node)) {
      const name = callName(ts, node);
      if (name !== null && SYNC_MARKERS.has(name)) validated = true;
      const sinkKind = name === null ? null : callSinkKind(node, name);
      if (sinkKind !== null) addSink(sinkKind, node);
    }
    if (assignsSlotExpiry(node)) addSink('slot-media-expires-at', node);
    if (assignsUploadExpiry(node)) addSink('video-upload-expires-at', node);
    ts.forEachChild(node, visit);
  };
  visit(source);

  return { file, sinks, validated, imports: importsOf(ts, source) };
}
