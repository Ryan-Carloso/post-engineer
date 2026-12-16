import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { callName, chainReadsTable, importsOf, stringArg as stringArgOf } from '../cli/source-scan.mjs';

const require = createRequire(fileURLToPath(new URL('../../../apps/web/package.json', import.meta.url)));
const ts = require('typescript');

const VALIDATION_MARKERS = new Set([
  'validatePublishPlan',
  'buildProviderPlan',
  'validateRequiredPublishFields',
  'validateRequiredAccountFields',
  'validateStoredPublishSlot',
  'validateOwnedSlotPlan',
  'validatePublishExistingPlan',
  'validatePublishExistingContext',
  'publishExistingPlanFailure',
  'publishExistingInputPlanFailure',
  'publishExistingContextFailure',
  'checkPublishExistingSemantics',
]);

const DANGEROUS_STATUSES = new Set(['ready', 'awaiting_approval', 'publishing']);
const DANGEROUS_STATUS_IDENTIFIERS = new Set(['SLOT_PUBLISHING']);

function stringArg(node, index = 0) {
  return stringArgOf(ts, node, index);
}

function chainHasScheduledPosts(node) {
  return chainReadsTable(ts, node, 'scheduled_posts');
}

function dangerousStatusValue(node, stringConstants = new Map()) {
  if (ts.isStringLiteral(node)) return DANGEROUS_STATUSES.has(node.text);
  if (ts.isIdentifier(node)) {
    if (DANGEROUS_STATUS_IDENTIFIERS.has(node.text)) return true;
    const resolved = stringConstants.get(node.text);
    if (resolved === undefined) return false;
    const values = resolved instanceof Set ? resolved : new Set([resolved]);
    return [...values].some((value) => DANGEROUS_STATUSES.has(value));
  }
  return false;
}

function objectHasDangerousStatus(node, stringConstants = new Map(), objectConstants = new Map()) {
  if (!ts.isObjectLiteralExpression(node)) return false;
  return node.properties.some((property) => {
    if (ts.isSpreadAssignment(property)) {
      const spread = property.expression;
      if (!ts.isIdentifier(spread)) return false;
      const assigned = objectConstants.get(spread.text) ?? [];
      const literals = assigned instanceof Set ? [...assigned] : assigned;
      return literals.some((literal) => objectHasDangerousStatus(literal, stringConstants, objectConstants));
    }
    if (!ts.isPropertyAssignment(property)) return false;
    const name = property.name;
    const key = ts.isIdentifier(name) || ts.isStringLiteral(name) ? name.text : null;
    return key === 'status' && dangerousStatusValue(property.initializer, stringConstants);
  });
}

function updateArgIsDangerous(node, objectConstants = new Map(), stringConstants = new Map()) {
  const arg = node.arguments[0];
  if (arg === undefined) return false;
  if (objectHasDangerousStatus(arg, stringConstants, objectConstants)) return true;
  if (!ts.isIdentifier(arg)) return false;
  if (arg.text === 'patch' || arg.text === 'fields') return true;
  const assigned = objectConstants.get(arg.text) ?? [];
  const literals = assigned instanceof Set ? [...assigned] : assigned;
  return literals.some((literal) => objectHasDangerousStatus(literal, stringConstants, objectConstants));
}

function collectConstants(tsModule, source) {
  const stringConstants = new Map();
  const objectConstants = new Map();
  const visit = (node) => {
    if (tsModule.isVariableDeclaration(node) && tsModule.isIdentifier(node.name) && node.initializer !== undefined) {
      if (tsModule.isStringLiteral(node.initializer)) {
        if (!stringConstants.has(node.name.text)) stringConstants.set(node.name.text, new Set());
        stringConstants.get(node.name.text).add(node.initializer.text);
      }
      if (tsModule.isObjectLiteralExpression(node.initializer)) {
        if (!objectConstants.has(node.name.text)) objectConstants.set(node.name.text, []);
        objectConstants.get(node.name.text).push(node.initializer);
      }
    }
    tsModule.forEachChild(node, visit);
  };
  visit(source);
  return { stringConstants, objectConstants };
}

export function scanSource(file, text) {
  const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const sinks = [];
  let validated = false;
  const { stringConstants, objectConstants } = collectConstants(ts, source);
  const frames = [];
  let nextFrameId = 0;

  const lineOf = (node) => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
  const addSink = (sinkKind, node, frame) =>
    sinks.push({
      file,
      kind: sinkKind,
      line: lineOf(node),
      pos: node.getStart(source),
      frameId: frame?.id ?? null,
      outOfOrder: false,
    });

  const isFunctionLike = (node) =>
    ts.isFunctionDeclaration(node) || ts.isArrowFunction(node) || ts.isFunctionExpression(node);

  const visit = (node, frame) => {
    let currentFrame = frame;
    if (isFunctionLike(node)) {
      currentFrame = { id: nextFrameId, markers: [] };
      nextFrameId += 1;
      frames.push(currentFrame);
    }
    if (ts.isCallExpression(node)) {
      const name = callName(ts, node);
      const pos = node.getStart(source);
      if (name !== null && VALIDATION_MARKERS.has(name)) {
        validated = true;
        currentFrame?.markers.push(pos);
      }

      if (name === 'insert' && chainHasScheduledPosts(node.expression)) {
        addSink('scheduled-posts-insert', node, currentFrame);
      }
      if (
        name === 'update' &&
        chainHasScheduledPosts(node.expression) &&
        updateArgIsDangerous(node, objectConstants, stringConstants)
      ) {
        addSink('scheduled-posts-update', node, currentFrame);
      }
      if (name === 'rpc' && stringArg(node) === 'retry_failed_slot') {
        addSink('retry-failed-slot', node, currentFrame);
      }
      if (name === 'rpc' && stringArg(node) === 'claim_next_publish_slot') {
        addSink('claim-publish-slot', node, currentFrame);
      }
      if (name === 'publishHeldMedia') {
        addSink('publish-held-media', node, currentFrame);
      }
      if (name === 'persistOutcomes' && node.arguments.some((arg) => objectHasDangerousStatus(arg, stringConstants, objectConstants))) {
        addSink('persist-outcomes-status', node, currentFrame);
      }
      if (name === 'updateSlot' && node.arguments.some((arg) => objectHasDangerousStatus(arg, stringConstants, objectConstants))) {
        addSink('update-slot-status', node, currentFrame);
      }
    }

    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isPropertyAccessExpression(node.left) &&
      node.left.name.text === 'status' &&
      dangerousStatusValue(node.right, stringConstants)
    ) {
      addSink('status-assignment', node, currentFrame);
    }

    ts.forEachChild(node, (child) => visit(child, currentFrame));
  };
  visit(source, null);

  const frameById = new Map(frames.map((frame) => [frame.id, frame]));
  for (const sink of sinks) {
    const frame = sink.frameId === null ? undefined : frameById.get(sink.frameId);
    if (frame !== undefined && frame.markers.length > 0 && frame.markers.every((pos) => pos > sink.pos)) {
      sink.outOfOrder = true;
    }
  }

  return { file, sinks, validated, imports: importsOf(ts, source) };
}
