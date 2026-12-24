export function getJsxName(node) {
  if (node === undefined || node === null) return null;
  if (node.type === 'JSXIdentifier') return node.name;
  if (node.type === 'JSXMemberExpression') {
    const object = getJsxName(node.object);
    return object === null ? null : `${object}.${node.property.name}`;
  }
  if (node.type === 'JSXNamespacedName') return `${node.namespace.name}:${node.name.name}`;
  return null;
}

export function getJsxElementName(element) {
  if (element === undefined || element === null) return null;
  if (element.type !== 'JSXOpeningElement' && element.type !== 'JSXElement') return null;
  const opening = element.type === 'JSXElement' ? element.openingElement : element;
  return getJsxName(opening.name);
}

export function getJsxAttribute(opening, name) {
  if (opening === undefined || opening === null || opening.attributes === undefined) return null;
  for (const attr of opening.attributes) {
    if (attr.type !== 'JSXAttribute') continue;
    if (attr.name.type === 'JSXIdentifier' && attr.name.name === name) return attr;
  }
  return null;
}

export function hasJsxAttribute(opening, name) {
  return getJsxAttribute(opening, name) !== null;
}

export function stringFromNode(node) {
  if (node === undefined || node === null) return null;
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0) {
    return node.quasis.map((quasi) => quasi.value.cooked ?? quasi.value.raw).join('');
  }
  if (node.type === 'JSXExpressionContainer') return stringFromNode(node.expression);
  if (node.type === 'JSXText') return node.value;
  return null;
}

export function attrString(opening, name) {
  const attr = getJsxAttribute(opening, name);
  if (attr === null) return null;
  if (attr.value === null) return '';
  return stringFromNode(attr.value);
}

export function attrValueNode(opening, name) {
  const attr = getJsxAttribute(opening, name);
  if (attr === null) return null;
  return attr.value;
}

export function collectStringLeaves(node, leaves = []) {
  if (node === undefined || node === null || typeof node !== 'object') return leaves;
  if (Array.isArray(node)) {
    for (const item of node) collectStringLeaves(item, leaves);
    return leaves;
  }
  if (node.type === 'Literal' && typeof node.value === 'string') {
    leaves.push({ node, value: node.value });
    return leaves;
  }
  if (node.type === 'TemplateElement') {
    leaves.push({ node, value: node.value.cooked ?? node.value.raw });
    return leaves;
  }
  if (node.type === 'JSXText') {
    leaves.push({ node, value: node.value });
    return leaves;
  }
  if (node.type === 'ImportDeclaration' || node.type === 'ExportNamedDeclaration' || node.type === 'ExportAllDeclaration') {
    if (node.type !== 'ExportNamedDeclaration') return leaves;
    if (node.source !== null && node.source !== undefined) return leaves;
  }
  for (const key of Object.keys(node)) {
    if (key === 'parent' || key === 'loc' || key === 'range' || key === 'tokens' || key === 'comments') continue;
    const value = node[key];
    if (value !== null && typeof value === 'object') collectStringLeaves(value, leaves);
  }
  return leaves;
}

export function classNameLeaves(attr, leaves = []) {
  if (attr === null) return leaves;
  return collectStringLeaves(attr.value, leaves);
}

export function splitClassTokens(value) {
  return value.split(/\s+/).filter((token) => token.length > 0);
}

export function baseUtility(token) {
  let base = token;
  const lastColon = base.lastIndexOf(':');
  if (lastColon !== -1) base = base.slice(lastColon + 1);
  while (base.startsWith('!')) base = base.slice(1);
  return base;
}

export function classTokensOf(opening, name = 'className') {
  const attr = getJsxAttribute(opening, name);
  if (attr === null) return [];
  const tokens = [];
  for (const leaf of classNameLeaves(attr)) {
    for (const token of splitClassTokens(leaf.value)) tokens.push(token);
  }
  return tokens;
}

export function classTokensFromExpression(node) {
  const tokens = [];
  for (const leaf of collectStringLeaves(node)) {
    for (const token of splitClassTokens(leaf.value)) tokens.push(token);
  }
  return tokens;
}

export function hasClassNameToken(opening, predicate) {
  return classTokensOf(opening).some((token) => predicate(baseUtility(token), token));
}

export function walk(node, visitor, ancestors = []) {
  if (node === undefined || node === null || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) walk(item, visitor, ancestors);
    return;
  }
  if (typeof node.type !== 'string') return;
  const enterResult = visitor(node, ancestors);
  if (enterResult === false) return;
  const nextAncestors = ancestors.concat(node);
  for (const key of Object.keys(node)) {
    if (key === 'parent' || key === 'loc' || key === 'range' || key === 'tokens' || key === 'comments') continue;
    const value = node[key];
    if (value !== null && typeof value === 'object') walk(value, visitor, nextAncestors);
  }
}

export function findAncestor(ancestors, predicate) {
  for (let index = ancestors.length - 1; index >= 0; index -= 1) {
    if (predicate(ancestors[index])) return ancestors[index];
  }
  return null;
}

export function isFunctionNode(node) {
  return node.type === 'FunctionDeclaration'
    || node.type === 'FunctionExpression'
    || node.type === 'ArrowFunctionExpression';
}

export function enclosingFunctionName(node, ancestors) {
  for (let index = ancestors.length - 1; index >= 0; index -= 1) {
    const current = ancestors[index];
    if (current.type === 'FunctionDeclaration' && current.id !== null) return current.id.name;
    if (current.type === 'VariableDeclarator' && current.id.type === 'Identifier') return current.id.name;
    if (current.type === 'Property' && current.key.type === 'Identifier') return current.key.name;
  }
  return null;
}

export function identifierNamesIn(node, out = new Set()) {
  if (node === undefined || node === null || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const item of node) identifierNamesIn(item, out);
    return out;
  }
  if (node.type === 'Identifier') out.add(node.name);
  for (const key of Object.keys(node)) {
    if (key === 'parent' || key === 'loc' || key === 'range') continue;
    const value = node[key];
    if (value !== null && typeof value === 'object') identifierNamesIn(value, out);
  }
  return out;
}

export function isTranslationCall(node) {
  if (node === undefined || node === null || node.type !== 'CallExpression') return false;
  if (node.callee.type === 'Identifier' && node.callee.name === 't') return true;
  if (node.callee.type === 'MemberExpression' && !node.callee.computed && node.callee.property.type === 'Identifier' && node.callee.property.name === 't') return true;
  return false;
}

export function staticTranslationKey(node) {
  if (!isTranslationCall(node)) return null;
  const first = node.arguments[0];
  if (first === undefined || first === null) return null;
  if (first.type === 'Literal' && typeof first.value === 'string') return first.value;
  return null;
}

export function normalizeCopy(value) {
  return value.replace(/\s+/g, ' ').trim();
}

export const FOCUS_WEIGHT_CLASSES = new Set([
  'font-thin',
  'font-extralight',
  'font-light',
  'font-normal',
  'font-medium',
  'font-semibold',
  'font-bold',
  'font-extrabold',
  'font-black',
]);

export function weightTokensInValue(value) {
  const weights = new Set();
  for (const token of splitClassTokens(value)) {
    const base = baseUtility(token);
    if (FOCUS_WEIGHT_CLASSES.has(base)) weights.add(base);
  }
  return weights;
}
