import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(fileURLToPath(new URL('../../../apps/web/package.json', import.meta.url)));
const ts = require('typescript');

const ERROR_CALLS = new Map([
  ['apiErrorResponse', 2],
  ['routeErrorResponse', 3],
]);

function calleeName(node) {
  if (ts.isIdentifier(node.expression)) return node.expression.text;
  if (ts.isPropertyAccessExpression(node.expression)) return node.expression.name.text;
  return null;
}

function propertyName(prop) {
  if (ts.isPropertyAssignment(prop) || ts.isShorthandPropertyAssignment(prop)) return prop.name.text;
  return null;
}

function isValidationCodeValue(node) {
  if (ts.isPropertyAccessExpression(node)) return node.name.text === 'VALIDATION_FAILED';
  if (ts.isStringLiteral(node)) return node.text === 'VALIDATION_FAILED';
  return false;
}

function analyzeOptions(arg) {
  if (arg === undefined) {
    return { hasField: false, hasSpread: false, fieldAfterSpread: false, validationCode: false, unresolved: false };
  }
  if (!ts.isObjectLiteralExpression(arg)) {
    return { hasField: false, hasSpread: false, fieldAfterSpread: false, validationCode: false, unresolved: true };
  }
  let hasField = false;
  let hasSpread = false;
  let validationCode = false;
  let lastSpreadIndex = -1;
  let fieldIndex = -1;
  arg.properties.forEach((prop, index) => {
    if (ts.isSpreadAssignment(prop)) {
      hasSpread = true;
      lastSpreadIndex = index;
      return;
    }
    const name = propertyName(prop);
    if (name === 'field') {
      hasField = true;
      fieldIndex = index;
    }
    if (name === 'code' && ts.isPropertyAssignment(prop) && isValidationCodeValue(prop.initializer)) {
      validationCode = true;
    }
    if (name === 'extra' && ts.isPropertyAssignment(prop) && ts.isObjectLiteralExpression(prop.initializer)) {
      let innerFieldIndex = -1;
      let innerLastSpreadIndex = -1;
      prop.initializer.properties.forEach((inner, innerIndex) => {
        if (ts.isSpreadAssignment(inner)) {
          hasSpread = true;
          innerLastSpreadIndex = innerIndex;
          return;
        }
        if (propertyName(inner) === 'field') {
          hasField = true;
          innerFieldIndex = innerIndex;
        }
      });
      if (innerFieldIndex > innerLastSpreadIndex) fieldIndex = index;
    }
  });
  const fieldAfterSpread = hasField && fieldIndex > lastSpreadIndex;
  return { hasField, hasSpread, fieldAfterSpread, validationCode, unresolved: false };
}

function collectNumericConsts(source) {
  const consts = new Map();
  const visit = (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer !== undefined) {
      const init = ts.isAsExpression(node.initializer) ? node.initializer.expression : node.initializer;
      if (ts.isNumericLiteral(init)) consts.set(node.name.text, Number(init.text));
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return consts;
}

function resolveStatus(statusArg, consts) {
  if (statusArg === undefined) return null;
  if (ts.isNumericLiteral(statusArg)) return Number(statusArg.text);
  if (ts.isIdentifier(statusArg) && consts.has(statusArg.text)) return consts.get(statusArg.text);
  return null;
}

export function scanSource(file, text) {
  const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const consts = collectNumericConsts(source);
  const lineOf = (node) => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
  const sites = [];
  let judged = 0;
  let unresolved = 0;
  const visit = (node) => {
    if (ts.isCallExpression(node)) {
      const callee = calleeName(node);
      const optionsIndex = callee === null ? undefined : ERROR_CALLS.get(callee);
      if (optionsIndex !== undefined) {
        const status = resolveStatus(node.arguments[0], consts);
        const options = analyzeOptions(node.arguments[optionsIndex]);
        const unreadableOptions = options.unresolved || (options.hasSpread && !options.fieldAfterSpread);
        if (unreadableOptions) {
          if (status !== null && status >= 400) {
            judged += 1;
            sites.push({ line: lineOf(node), callee, status, rule: 'unresolved-options-field' });
          } else {
            unresolved += 1;
          }
        } else if (options.validationCode && !options.hasField && (status === null || status >= 400)) {
          judged += 1;
          sites.push({ line: lineOf(node), callee, status, rule: 'validation-code-field' });
        } else if (status === 400 && !options.hasField) {
          judged += 1;
          sites.push({ line: lineOf(node), callee, status, rule: 'status-400-field' });
        } else if (status !== null && status >= 400) {
          judged += 1;
        } else {
          unresolved += 1;
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { file, judged, unresolved, sites };
}
