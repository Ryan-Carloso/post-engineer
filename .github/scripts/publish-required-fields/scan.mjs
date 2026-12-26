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
  'validateBoundPlan',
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

function enclosingScopes(node) {
  const scopes = [];
  let current = node.parent;
  while (current !== undefined) {
    if (ts.isFunctionLike(current) || ts.isSourceFile(current)) scopes.push(current);
    current = current.parent;
  }
  return scopes;
}

function nearestScopeDecls(decls, name, usageNode) {
  const usagePos = usageNode.getStart();
  for (const scope of enclosingScopes(usageNode)) {
    const inScope = decls.filter((decl) => decl.name === name && decl.scope === scope);
    if (inScope.length === 0) continue;
    const before = inScope.filter((decl) => decl.pos < usagePos);
    return before.length > 0 ? before : inScope;
  }
  return [];
}

function resolveStringValues(name, usageNode, stringDecls) {
  const values = new Set(nearestScopeDecls(stringDecls, name, usageNode).map((decl) => decl.value));
  return values.size === 1 ? values : new Set();
}

function resolveObjectLiterals(name, usageNode, objectDecls) {
  return nearestScopeDecls(objectDecls, name, usageNode).map((decl) => decl.value);
}

function dangerousStatusValue(node, constants) {
  if (ts.isStringLiteral(node)) return DANGEROUS_STATUSES.has(node.text);
  if (ts.isIdentifier(node)) {
    if (DANGEROUS_STATUS_IDENTIFIERS.has(node.text)) return true;
    return [...resolveStringValues(node.text, node, constants.stringDecls)].some((value) => DANGEROUS_STATUSES.has(value));
  }
  return false;
}

function objectHasDangerousStatus(node, constants) {
  if (!ts.isObjectLiteralExpression(node)) return false;
  return node.properties.some((property) => {
    if (ts.isSpreadAssignment(property)) {
      const spread = property.expression;
      if (!ts.isIdentifier(spread)) return true;
      const literals = resolveObjectLiterals(spread.text, spread, constants.objectDecls);
      if (literals.length === 0) return true;
      return literals.some((literal) => objectHasDangerousStatus(literal, constants));
    }
    if (!ts.isPropertyAssignment(property)) return false;
    const name = property.name;
    const key = ts.isIdentifier(name) || ts.isStringLiteral(name) ? name.text : null;
    return key === 'status' && dangerousStatusValue(property.initializer, constants);
  });
}

function payloadArgIsDangerous(arg, constants) {
  if (objectHasDangerousStatus(arg, constants)) return true;
  if (!ts.isIdentifier(arg)) return false;
  const literals = resolveObjectLiterals(arg.text, arg, constants.objectDecls);
  if (literals.length === 0) return true;
  return literals.some((literal) => objectHasDangerousStatus(literal, constants));
}

function updateArgIsDangerous(node, constants) {
  const arg = node.arguments[0];
  if (arg === undefined) return false;
  return payloadArgIsDangerous(arg, constants);
}

function collectNamedFunctions(source) {
  const byName = new Map();
  const nameByNode = new Map();
  const visit = (node) => {
    let name = null;
    let fnNode = null;
    if (ts.isFunctionDeclaration(node) && node.name !== undefined) {
      name = node.name.text;
      fnNode = node;
    } else if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer !== undefined &&
      (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))
    ) {
      name = node.name.text;
      fnNode = node.initializer;
    }
    if (name !== null && fnNode !== null) {
      byName.set(name, fnNode);
      nameByNode.set(fnNode, name);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { byName, nameByNode };
}

function collectDeclarations(source) {
  const stringDecls = [];
  const objectDecls = [];
  const visit = (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer !== undefined) {
      const scope = enclosingScopes(node)[0];
      if (ts.isStringLiteral(node.initializer)) {
        stringDecls.push({ name: node.name.text, value: node.initializer.text, scope, pos: node.getStart(source) });
      }
      if (ts.isObjectLiteralExpression(node.initializer)) {
        objectDecls.push({ name: node.name.text, value: node.initializer, scope, pos: node.getStart(source) });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { stringDecls, objectDecls };
}

export function scanSource(file, text) {
  const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const sinks = [];
  let validated = false;
  const constants = collectDeclarations(source);
  const namedFunctions = collectNamedFunctions(source);
  const frames = [];
  const moduleCalls = [];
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
      currentFrame = { id: nextFrameId, markers: [], calls: [], name: namedFunctions.nameByNode.get(node) ?? null };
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
      if (name !== null && namedFunctions.byName.has(name)) {
        if (currentFrame === null) {
          moduleCalls.push({ callee: name, pos });
        } else {
          currentFrame.calls.push({ callee: name, pos });
        }
      }

      if (name === 'insert' && chainHasScheduledPosts(node.expression)) {
        addSink('scheduled-posts-insert', node, currentFrame);
      }
      if (
        name === 'update' &&
        chainHasScheduledPosts(node.expression) &&
        updateArgIsDangerous(node, constants)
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
      if (
        name === 'persistOutcomes' &&
        node.arguments.slice(node.arguments.length > 1 ? 1 : 0).some((arg) => payloadArgIsDangerous(arg, constants))
      ) {
        addSink('persist-outcomes-status', node, currentFrame);
      }
      if (name === 'updateSlot' && node.arguments.slice(1).some((arg) => payloadArgIsDangerous(arg, constants))) {
        addSink('update-slot-status', node, currentFrame);
      }
    }

    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isPropertyAccessExpression(node.left) &&
      node.left.name.text === 'status' &&
      dangerousStatusValue(node.right, constants)
    ) {
      addSink('status-assignment', node, currentFrame);
    }

    ts.forEachChild(node, (child) => visit(child, currentFrame));
  };
  visit(source, null);

  const frameById = new Map(frames.map((frame) => [frame.id, frame]));
  const frameByName = new Map();
  for (const frame of frames) {
    if (frame.name !== null && !frameByName.has(frame.name)) frameByName.set(frame.name, frame);
  }
  const effectiveFirstMarker = (frame, seen) => {
    let best = frame.markers.length > 0 ? Math.min(...frame.markers) : Infinity;
    for (const call of frame.calls) {
      const callee = frameByName.get(call.callee);
      if (callee === undefined || seen.has(callee.id)) continue;
      seen.add(callee.id);
      const sub = effectiveFirstMarker(callee, seen);
      if (sub !== Infinity && call.pos < best) best = call.pos;
    }
    return best;
  };
  const effectiveByFrame = new Map(frames.map((frame) => [frame.id, effectiveFirstMarker(frame, new Set([frame.id]))]));
  const callersOf = (frame) => {
    const callers = [];
    if (frame.name === null) return callers;
    for (const call of moduleCalls) {
      if (call.callee === frame.name) callers.push({ frame: null, pos: call.pos, effectiveFirst: Infinity });
    }
    for (const caller of frames) {
      if (caller.id === frame.id) continue;
      for (const call of caller.calls) {
        if (call.callee === frame.name) {
          callers.push({ frame: caller, pos: call.pos, effectiveFirst: effectiveByFrame.get(caller.id) ?? Infinity });
        }
      }
    }
    return callers;
  };
  const unsafeChain = (frame, seen) => {
    for (const caller of callersOf(frame)) {
      if (caller.effectiveFirst <= caller.pos) continue;
      if (caller.frame === null) return true;
      if (callersOf(caller.frame).length === 0) return true;
      if (seen.has(caller.frame.id)) continue;
      seen.add(caller.frame.id);
      if (unsafeChain(caller.frame, seen)) return true;
    }
    return false;
  };
  for (const sink of sinks) {
    const frame = sink.frameId === null ? undefined : frameById.get(sink.frameId);
    if (frame === undefined) continue;
    const effectiveFirst = effectiveByFrame.get(frame.id) ?? Infinity;
    if (effectiveFirst > sink.pos && effectiveFirst !== Infinity) {
      sink.outOfOrder = true;
      continue;
    }
    if (effectiveFirst < sink.pos) continue;
    if (unsafeChain(frame, new Set())) {
      sink.outOfOrder = true;
    }
  }

  return { file, sinks, validated, imports: importsOf(ts, source) };
}
