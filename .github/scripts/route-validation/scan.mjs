import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { callName, importsOf } from '../cli/source-scan.mjs';

const require = createRequire(fileURLToPath(new URL('../../../apps/web/package.json', import.meta.url)));
const ts = require('typescript');

export const MUTATING_METHODS = ['POST', 'PATCH', 'PUT', 'DELETE'];
const VALIDATION_CALL = /^(validate|parse|check)[A-Z]/;
const BODY_READ_CALLS = new Set(['json', 'formData', 'text']);
const RESPONSE_RECEIVERS = new Set(['NextResponse', 'Response', 'response', 'res']);

function receiverName(node) {
  if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return null;
  let receiver = node.expression.expression;
  while (ts.isCallExpression(receiver) && ts.isPropertyAccessExpression(receiver.expression)) {
    receiver = receiver.expression.expression;
  }
  return ts.isIdentifier(receiver) ? receiver.text : null;
}

function isBodyRead(node) {
  const name = callName(ts, node);
  if (name === null || !BODY_READ_CALLS.has(name)) return false;
  if (!ts.isPropertyAccessExpression(node.expression)) return false;
  return !RESPONSE_RECEIVERS.has(receiverName(node));
}

function isValidationCall(node) {
  const name = callName(ts, node);
  if (name === null) return false;
  if (VALIDATION_CALL.test(name) && receiverName(node) !== 'JSON') return true;
  if (!ts.isPropertyAccessExpression(node.expression)) return false;
  if (!['safeParse', 'parse'].includes(name)) return false;
  return receiverName(node) !== 'JSON';
}

function literalStatus(node) {
  const init = node.arguments?.[1];
  if (init === undefined || !ts.isObjectLiteralExpression(init)) return null;
  for (const prop of init.properties) {
    if (
      ts.isPropertyAssignment(prop) &&
      prop.name.text === 'status' &&
      ts.isNumericLiteral(prop.initializer)
    ) {
      return Number(prop.initializer.text);
    }
  }
  return null;
}

function isSuccessResponseReturn(node) {
  const expr = node.expression;
  if (expr === undefined) return false;
  const isResponseConstructor =
    ts.isNewExpression(expr) &&
    ((ts.isIdentifier(expr.expression) &&
      (expr.expression.text === 'Response' || expr.expression.text === 'NextResponse')) ||
      (ts.isPropertyAccessExpression(expr.expression) && expr.expression.name.text === 'NextResponse'));
  if (isResponseConstructor) {
    const status = literalStatus(expr);
    return status === null || status < 400;
  }
  if (!ts.isCallExpression(expr) || callName(ts, expr) !== 'json') return false;
  if (!RESPONSE_RECEIVERS.has(receiverName(expr))) return false;
  const status = literalStatus(expr);
  return status === null || status < 400;
}

function functionLikeOf(node) {
  if (ts.isFunctionDeclaration(node)) return node;
  if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) return node;
  return null;
}

function collectFunctions(source) {
  const byName = new Map();
  for (const statement of source.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name !== undefined) {
      byName.set(statement.name.text, statement);
    }
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name) || declaration.initializer === undefined) continue;
        const fn = functionLikeOf(declaration.initializer);
        if (fn !== null) byName.set(declaration.name.text, fn);
      }
    }
  }
  return byName;
}

function importBindingsOf(source) {
  const bindings = {};
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const specifier = statement.moduleSpecifier.text;
    const clause = statement.importClause;
    if (clause === undefined) continue;
    if (clause.name !== undefined) bindings[clause.name.text] = specifier;
    if (clause.namedBindings !== undefined) {
      if (ts.isNamespaceImport(clause.namedBindings)) {
        bindings[clause.namedBindings.name.text] = specifier;
      } else {
        for (const element of clause.namedBindings.elements) {
          bindings[element.name.text] = specifier;
        }
      }
    }
  }
  return bindings;
}

function importOriginsOf(source) {
  const origins = Object.create(null);
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const specifier = statement.moduleSpecifier.text;
    const clause = statement.importClause;
    if (clause === undefined) continue;
    if (clause.name !== undefined) origins[clause.name.text] = { specifier, importedName: 'default', namespace: false };
    if (clause.namedBindings !== undefined) {
      if (ts.isNamespaceImport(clause.namedBindings)) {
        origins[clause.namedBindings.name.text] = { specifier, importedName: null, namespace: true };
      } else {
        for (const element of clause.namedBindings.elements) {
          origins[element.name.text] = {
            specifier,
            importedName: element.propertyName?.text ?? element.name.text,
            namespace: false,
          };
        }
      }
    }
  }
  return origins;
}

const WRITE_CALLS = new Set(['insert', 'update', 'upsert', 'delete', 'rpc']);

function analyzeFunction(fn, functionsByName, source, visited = new Set()) {
  visited.add(fn);
  let hasBodyRead = false;
  let validated = false;
  const calledNames = new Set();
  const validationPositions = [];
  const writePositions = [];
  const responsePositions = [];
  const callSites = new Map();
  const visit = (node) => {
    if (node !== fn && functionLikeOf(node) !== null) return;
    if (ts.isReturnStatement(node) && isSuccessResponseReturn(node)) {
      responsePositions.push(node.expression === undefined ? node.getStart(source) : node.expression.getEnd());
    }
    if (ts.isCallExpression(node)) {
      const pos = node.getStart(source);
      if (isBodyRead(node)) hasBodyRead = true;
      if (isValidationCall(node)) {
        validated = true;
        validationPositions.push(pos);
      }
      const name = callName(ts, node);
      if (name !== null && WRITE_CALLS.has(name)) writePositions.push(pos);
      if (name !== null) calledNames.add(name);
      if (
        name !== null &&
        ts.isPropertyAccessExpression(node.expression) &&
        ts.isIdentifier(node.expression.expression)
      ) {
        calledNames.add(`${node.expression.expression.text}.${name}`);
      }
      if (ts.isIdentifier(node.expression)) {
        calledNames.add(node.expression.text);
        if (!callSites.has(node.expression.text)) callSites.set(node.expression.text, []);
        callSites.get(node.expression.text).push(pos);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(fn);
  let validationAfterWrite = false;
  let validationAfterResponse = false;
  for (const name of [...calledNames]) {
    const helper = functionsByName.get(name);
    if (helper === undefined || helper === fn || visited.has(helper)) continue;
    visited.add(helper);
    const inner = analyzeFunction(helper, functionsByName, source, visited);
    hasBodyRead = hasBodyRead || inner.hasBodyRead;
    validated = validated || inner.validated;
    validationAfterWrite = validationAfterWrite || inner.validationAfterWrite;
    validationAfterResponse = validationAfterResponse || inner.validationAfterResponse;
    if (inner.wrote) {
      for (const pos of callSites.get(name) ?? []) writePositions.push(pos);
    }
    if (inner.validated) {
      for (const pos of callSites.get(name) ?? []) validationPositions.push(pos);
    }
    if (inner.returnedResponse) {
      for (const pos of callSites.get(name) ?? []) responsePositions.push(pos);
    }
    for (const innerName of inner.calledNames) calledNames.add(innerName);
  }
  if (
    writePositions.length > 0 &&
    validationPositions.length > 0 &&
    Math.min(...writePositions) < Math.min(...validationPositions)
  ) {
    validationAfterWrite = true;
  }
  if (
    responsePositions.length > 0 &&
    validationPositions.length > 0 &&
    Math.min(...responsePositions) < Math.min(...validationPositions)
  ) {
    validationAfterResponse = true;
  }
  return {
    hasBodyRead,
    validated,
    validationAfterWrite,
    validationAfterResponse,
    wrote: writePositions.length > 0,
    returnedResponse: responsePositions.length > 0,
    calledNames: [...calledNames],
  };
}

export function scanSource(file, text) {
  const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const functionsByName = collectFunctions(source);
  const functionValidations = Object.create(null);
  for (const [name, fn] of functionsByName) {
    const analyzed = analyzeFunction(fn, functionsByName, source, new Set());
    functionValidations[name] = { validated: analyzed.validated, calledNames: analyzed.calledNames };
  }
  const lineOf = (node) => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;

  function handlerTargets(node) {
    const fn = functionLikeOf(node);
    if (fn !== null) return [fn];
    if (ts.isCallExpression(node)) {
      const targets = [];
      for (const arg of node.arguments) {
        if (ts.isIdentifier(arg) && functionsByName.has(arg.text)) {
          targets.push(functionsByName.get(arg.text));
        } else {
          const argFn = functionLikeOf(arg);
          if (argFn !== null) targets.push(argFn);
        }
      }
      return targets;
    }
    return [];
  }

  const methods = [];
  for (const statement of source.statements) {
    const entries = [];
    if (ts.isFunctionDeclaration(statement) && statement.name !== undefined && MUTATING_METHODS.includes(statement.name.text)) {
      entries.push({ name: statement.name.text, node: statement, targets: handlerTargets(statement) });
    }
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name) || !MUTATING_METHODS.includes(declaration.name.text)) continue;
        const extraCalledNames = [];
        if (declaration.initializer !== undefined && ts.isCallExpression(declaration.initializer)) {
          for (const arg of declaration.initializer.arguments) {
            if (ts.isIdentifier(arg)) extraCalledNames.push(arg.text);
          }
          if (ts.isIdentifier(declaration.initializer.expression)) {
            extraCalledNames.push(declaration.initializer.expression.text);
          }
        }
        entries.push({
          name: declaration.name.text,
          node: declaration,
          targets: declaration.initializer === undefined ? [] : handlerTargets(declaration.initializer),
          extraCalledNames,
        });
      }
    }
    for (const entry of entries) {
      const visited = new Set();
      let hasBodyRead = false;
      let validated = false;
      let validationAfterWrite = false;
      let validationAfterResponse = false;
      const calledNames = new Set();
      for (const extra of entry.extraCalledNames ?? []) calledNames.add(extra);
      for (const target of entry.targets) {
        const analyzed = analyzeFunction(target, functionsByName, source, visited);
        hasBodyRead = hasBodyRead || analyzed.hasBodyRead;
        validated = validated || analyzed.validated;
        validationAfterWrite = validationAfterWrite || analyzed.validationAfterWrite;
        validationAfterResponse = validationAfterResponse || analyzed.validationAfterResponse;
        for (const called of analyzed.calledNames) calledNames.add(called);
      }
      methods.push({
        method: entry.name,
        line: lineOf(entry.node),
        hasBodyRead,
        validated,
        validationAfterWrite,
        validationAfterResponse,
        calledNames: [...calledNames],
      });
    }
  }
  methods.sort((a, b) => a.line - b.line);

  let validated = false;
  let hasBodyRead = methods.some((method) => method.hasBodyRead);
  const visit = (node) => {
    if (ts.isCallExpression(node)) {
      if (isValidationCall(node)) validated = true;
      if (isBodyRead(node)) hasBodyRead = true;
    }
    ts.forEachChild(node, visit);
  };
  visit(source);

  return {
    file,
    methods,
    validated,
    hasBodyRead,
    imports: importsOf(ts, source),
    importsByName: importBindingsOf(source),
    importOriginsByName: importOriginsOf(source),
    functionValidations,
  };
}
