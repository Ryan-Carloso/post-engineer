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
  if (arg === undefined) return { hasField: false, hasSpread: false, validationCode: false };
  if (!ts.isObjectLiteralExpression(arg)) return null;
  let hasField = false;
  let hasSpread = false;
  let validationCode = false;
  for (const prop of arg.properties) {
    if (ts.isSpreadAssignment(prop)) {
      hasSpread = true;
      continue;
    }
    const name = propertyName(prop);
    if (name === 'field') hasField = true;
    if (name === 'code' && ts.isPropertyAssignment(prop) && isValidationCodeValue(prop.initializer)) {
      validationCode = true;
    }
    if (name === 'extra' && ts.isPropertyAssignment(prop) && ts.isObjectLiteralExpression(prop.initializer)) {
      for (const inner of prop.initializer.properties) {
        if (ts.isSpreadAssignment(inner)) hasSpread = true;
        if (propertyName(inner) === 'field') hasField = true;
      }
    }
  }
  return { hasField, hasSpread, validationCode };
}

export function scanSource(file, text) {
  const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const lineOf = (node) => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
  const sites = [];
  let judged = 0;
  const visit = (node) => {
    if (ts.isCallExpression(node)) {
      const callee = calleeName(node);
      const optionsIndex = callee === null ? undefined : ERROR_CALLS.get(callee);
      if (optionsIndex !== undefined) {
        const statusArg = node.arguments[0];
        if (statusArg !== undefined && ts.isNumericLiteral(statusArg)) {
          const status = Number(statusArg.text);
          const options = analyzeOptions(node.arguments[optionsIndex]);
          if (options !== null && !options.hasSpread && status >= 400) {
            judged += 1;
            if (!options.hasField && options.validationCode) {
              sites.push({ line: lineOf(node), callee, status, rule: 'validation-code-field' });
            } else if (!options.hasField && status === 400) {
              sites.push({ line: lineOf(node), callee, status, rule: 'status-400-field' });
            }
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { file, judged, sites };
}
