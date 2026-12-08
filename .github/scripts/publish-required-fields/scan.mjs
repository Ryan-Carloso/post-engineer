import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(fileURLToPath(new URL('../../../apps/web/package.json', import.meta.url)));
const ts = require('typescript');

export const VALIDATION_MARKERS = new Set([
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

function callName(node) {
  if (!ts.isCallExpression(node)) return null;
  if (ts.isIdentifier(node.expression)) return node.expression.text;
  if (ts.isPropertyAccessExpression(node.expression)) return node.expression.name.text;
  return null;
}

function stringArg(node, index = 0) {
  const arg = node.arguments[index];
  return arg !== undefined && ts.isStringLiteral(arg) ? arg.text : null;
}

function chainHasScheduledPosts(node) {
  let current = node;
  while (current !== undefined) {
    if (ts.isCallExpression(current) && callName(current) === 'from' && stringArg(current) === 'scheduled_posts') {
      return true;
    }
    if (ts.isCallExpression(current) || ts.isPropertyAccessExpression(current)) {
      current = current.expression;
    } else {
      return false;
    }
  }
  return false;
}

function dangerousStatusValue(node) {
  if (ts.isStringLiteral(node)) return DANGEROUS_STATUSES.has(node.text);
  if (ts.isIdentifier(node)) return DANGEROUS_STATUS_IDENTIFIERS.has(node.text);
  return false;
}

function objectHasDangerousStatus(node) {
  if (!ts.isObjectLiteralExpression(node)) return false;
  return node.properties.some((property) => {
    if (!ts.isPropertyAssignment(property)) return false;
    const name = property.name;
    const key = ts.isIdentifier(name) || ts.isStringLiteral(name) ? name.text : null;
    return key === 'status' && dangerousStatusValue(property.initializer);
  });
}

function updateArgIsDangerous(node) {
  const arg = node.arguments[0];
  if (arg === undefined) return false;
  if (objectHasDangerousStatus(arg)) return true;
  return ts.isIdentifier(arg) && (arg.text === 'patch' || arg.text === 'fields');
}

function importsOf(source) {
  const imports = [];
  for (const statement of source.statements) {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
      imports.push(statement.moduleSpecifier.text);
    }
    if (ts.isExportDeclaration(statement) && statement.moduleSpecifier !== undefined && ts.isStringLiteral(statement.moduleSpecifier)) {
      imports.push(statement.moduleSpecifier.text);
    }
  }
  return imports;
}

export function scanSource(file, text) {
  const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const sinks = [];
  let validated = false;

  const lineOf = (node) => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
  const addSink = (sinkKind, node) => sinks.push({ file, kind: sinkKind, line: lineOf(node) });

  const visit = (node) => {
    if (ts.isCallExpression(node)) {
      const name = callName(node);
      if (name !== null && VALIDATION_MARKERS.has(name)) validated = true;

      if (name === 'insert' && chainHasScheduledPosts(node.expression)) {
        addSink('scheduled-posts-insert', node);
      }
      if (name === 'update' && chainHasScheduledPosts(node.expression) && updateArgIsDangerous(node)) {
        addSink('scheduled-posts-update', node);
      }
      if (name === 'rpc' && stringArg(node) === 'retry_failed_slot') {
        addSink('retry-failed-slot', node);
      }
      if (name === 'rpc' && stringArg(node) === 'claim_next_publish_slot') {
        addSink('claim-publish-slot', node);
      }
      if (name === 'publishHeldMedia') {
        addSink('publish-held-media', node);
      }
      if (name === 'persistOutcomes' && node.arguments.some(objectHasDangerousStatus)) {
        addSink('persist-outcomes-status', node);
      }
      if (name === 'updateSlot' && node.arguments.some(objectHasDangerousStatus)) {
        addSink('update-slot-status', node);
      }
    }

    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isPropertyAccessExpression(node.left) &&
      node.left.name.text === 'status' &&
      dangerousStatusValue(node.right)
    ) {
      addSink('status-assignment', node);
    }

    ts.forEachChild(node, visit);
  };
  visit(source);

  return { file, sinks, validated, imports: importsOf(source) };
}
