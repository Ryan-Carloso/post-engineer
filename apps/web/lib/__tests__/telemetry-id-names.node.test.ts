import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';
import { findRepoRoot } from '../../test/repo-root';

const SNAKE: Record<string, string> = {
  userId: 'user_id',
  scheduleId: 'schedule_id',
  uploadId: 'upload_id',
  accountId: 'account_id',
  personaId: 'persona_id',
};

function calleeName(expr: ts.Expression): string {
  if (ts.isIdentifier(expr)) return expr.text;
  if (ts.isPropertyAccessExpression(expr)) return expr.name.text;
  return '';
}

function receiverText(expr: ts.Expression): string {
  return ts.isPropertyAccessExpression(expr) ? expr.expression.getText() : '';
}

const TELEMETRY_ARG_INDEX = new Map<string, number[]>(Object.entries({
  logUploadError: [2],
  trackApiEvent: [1],
  trackPublishEvent: [1],
  trackClientEvent: [1],
  trackApiEventAs: [2],
  logClientError: [2],
  attachApiErrorProperties: [1],
  capture: [1],
  captureAs: [2],
  captureExceptionAs: [2],
  apiErrorResponse: [2],
  routeErrorResponse: [3],
  guardAlarm: [2],
  withWakeupAlarms: [0],
  track: [1],
}));

function telemetryArgs(call: ts.CallExpression): Array<[number, string]> {
  const name = calleeName(call.expression);
  const isLogger = /(^|\.)logger$/.test(receiverText(call.expression));
  if (isLogger && (name === 'warn' || name === 'info' || name === 'debug')) {
    return [[1, `logger.${name} metadata`]];
  }
  if (isLogger && name === 'error') return [[1, 'logger.error cause'], [2, 'logger.error metadata']];
  if (name === 'captureException') {
    return [[call.arguments.length >= 3 ? 2 : 1, 'captureException properties']];
  }
  return (TELEMETRY_ARG_INDEX.get(name) ?? []).map((index) => [index, `${name} telemetry`]);
}

function unwrap(node: ts.Expression): ts.Expression {
  if (ts.isCallExpression(node) && node.arguments.length === 1) return unwrap(node.arguments[0]);
  if (ts.isParenthesizedExpression(node)) return unwrap(node.expression);
  if (ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) return unwrap(node.expression);
  return node;
}

export function scanSource(fileName: string, text: string): string[] {
  const kind = fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, kind);
  const violations: string[] = [];
  const declarations = new Map<string, ts.Expression>();
  const functionParams = new Map<string, string[]>();

  function collect(node: ts.Node): void {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      if (!declarations.has(node.name.text)) declarations.set(node.name.text, node.initializer);
      const init = node.initializer;
      if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) {
        functionParams.set(node.name.text, init.parameters.map((p) => p.name.getText()));
      }
    }
    if (ts.isFunctionDeclaration(node) && node.name) {
      functionParams.set(node.name.text, node.parameters.map((p) => p.name.getText()));
    }
    ts.forEachChild(node, collect);
  }
  collect(sf);

  function lineOf(node: ts.Node): number {
    return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
  }

  function checkObject(obj: ts.ObjectLiteralExpression, context: string, seen: Set<string>): void {
    for (const prop of obj.properties) {
      if (ts.isSpreadAssignment(prop)) {
        checkExpression(prop.expression, context, seen);
        continue;
      }
      if (!prop.name) continue;
      const key = prop.name.getText(sf).replace(/['"]/g, '');
      if (key in SNAKE) {
        violations.push(
          `${fileName}:${lineOf(prop)} ${context} uses ${key}; telemetry ids are always ${SNAKE[key]}`,
        );
      }
      if ((key === 'metadata' || key === 'extra' || key === 'properties') && ts.isPropertyAssignment(prop)) {
        checkExpression(prop.initializer, `${context}.${key}`, seen);
      }
    }
  }

  function checkExpression(expr: ts.Expression, context: string, seen: Set<string>): void {
    const node = unwrap(expr);
    if (ts.isObjectLiteralExpression(node)) {
      checkObject(node, context, seen);
      return;
    }
    if (ts.isIdentifier(node) && !seen.has(node.text)) {
      const init = declarations.get(node.text);
      if (init) checkExpression(init, context, new Set([...seen, node.text]));
    }
  }

  function visit(node: ts.Node): void {
    if (ts.isCallExpression(node)) {
      for (const [index, context] of telemetryArgs(node)) {
        const arg = node.arguments[index];
        if (arg) checkExpression(arg, context, new Set());
      }
      const params = functionParams.get(calleeName(node.expression));
      if (params) {
        params.forEach((param, index) => {
          if ((param === 'metadata' || param === 'properties') && node.arguments[index]) {
            checkExpression(node.arguments[index], `${calleeName(node.expression)} ${param}`, new Set());
          }
        });
      }
    }
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isPropertyAccessExpression(node.left) &&
      ['properties', 'context', 'metadata', 'extra'].includes(node.left.expression.getText(sf)) &&
      node.left.name.text in SNAKE
    ) {
      violations.push(
        `${fileName}:${lineOf(node)} assignment uses ${node.left.name.text}; telemetry ids are always ${SNAKE[node.left.name.text]}`,
      );
    }
    ts.forEachChild(node, visit);
  }
  visit(sf);
  return violations;
}

function collectSources(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!['__tests__', 'node_modules', 'contracts'].includes(entry.name)) collectSources(full, out);
    } else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

describe('telemetry id property names', () => {
  it('flags camelCase ids in logger metadata', () => {
    const found = scanSource('x.ts', "logger.warn('m', { userId, accountId: a });");
    expect(found).toHaveLength(2);
    expect(found[0]).toContain('user_id');
  });

  it('flags camelCase ids reached through a metadata const and an options spread', () => {
    const source = [
      'const metadata = { personaId };',
      "logger.error('m', error, metadata);",
      'const base = { metadata: { userId } };',
      "routeErrorResponse(400, 'e', route, { ...base });",
    ].join('\n');
    expect(scanSource('x.ts', source)).toHaveLength(2);
  });

  it('flags camelCase ids in track properties and attached properties', () => {
    const source = [
      "trackApiEvent('e', { scheduleId });",
      'attachApiErrorProperties(response, { uploadId });',
      'properties.userId = user.id;',
    ].join('\n');
    expect(scanSource('x.ts', source)).toHaveLength(3);
  });

  it('accepts snake_case ids and leaves internal camelCase fields alone', () => {
    const source = [
      "logger.warn('m', { user_id: userId, slotId });",
      'const body = { personaId, userId };',
      "trackApiEvent('e', { persona_id: body.personaId });",
    ].join('\n');
    expect(scanSource('x.ts', source)).toEqual([]);
  });

  it('no production source emits a camelCase telemetry id', () => {
    const root = findRepoRoot(import.meta.url);
    const files = [
      ...collectSources(join(root, 'apps', 'web', 'app')),
      ...collectSources(join(root, 'apps', 'web', 'lib')),
    ].sort();
    const violations = files.flatMap((file) =>
      scanSource(relative(root, file), readFileSync(file, 'utf8')),
    );
    expect(violations, violations.join('\n')).toEqual([]);
  }, 60_000);
});
