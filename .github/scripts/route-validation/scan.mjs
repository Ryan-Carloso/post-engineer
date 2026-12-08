import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { callName, importsOf } from '../cli/source-scan.mjs';

const require = createRequire(fileURLToPath(new URL('../../../apps/web/package.json', import.meta.url)));
const ts = require('typescript');

export const MUTATING_METHODS = ['POST', 'PATCH', 'PUT'];
export const VALIDATION_CALL = /^(validate|parse|check)[A-Z]/;
export const BODY_READ_CALLS = new Set(['json', 'formData']);
export const PARSE_CALLS = new Set(['safeParse', 'parse']);

export function scanSource(file, text) {
  const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const methods = [];
  let validated = false;
  let hasBodyRead = false;

  const lineOf = (node) => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;

  for (const statement of source.statements) {
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name) && MUTATING_METHODS.includes(declaration.name.text)) {
          methods.push({ method: declaration.name.text, line: lineOf(statement) });
        }
      }
    }
    if (ts.isFunctionDeclaration(statement)) {
      if (statement.name !== undefined && MUTATING_METHODS.includes(statement.name.text)) {
        methods.push({ method: statement.name.text, line: lineOf(statement) });
      }
    }
  }

  const visit = (node) => {
    if (ts.isCallExpression(node)) {
      const name = callName(ts, node);
      const isPropertyCall = ts.isPropertyAccessExpression(node.expression);
      if (name !== null && VALIDATION_CALL.test(name)) validated = true;
      if (isPropertyCall && name !== null && PARSE_CALLS.has(name)) validated = true;
      if (isPropertyCall && name !== null && BODY_READ_CALLS.has(name)) hasBodyRead = true;
    }
    ts.forEachChild(node, visit);
  };
  visit(source);

  return { file, methods, validated, hasBodyRead, imports: importsOf(ts, source) };
}
