import {
  classNameLeaves,
  getJsxName,
  isFunctionNode,
  normalizeCopy,
  staticTranslationKey,
  stringFromNode,
} from './helpers.mjs';

const VISIBLE_PROPS = new Set([
  'title',
  'description',
  'label',
  'hint',
  'message',
  'body',
  'confirmLabel',
  'cancelLabel',
  'submitLabel',
  'closeLabel',
  'actionLabel',
]);

const TOOLTIP_TITLE_ELEMENTS = new Set([
  'button',
  'a',
  'Button',
  'Link',
  'TabsTrigger',
  'SheetTrigger',
  'DialogTrigger',
  'DropdownMenuItem',
]);

const SKIP_KEYS = new Set(['parent', 'loc', 'range', 'tokens', 'comments']);

function isHiddenClass(opening) {
  const attr = opening.attributes.find(
    (attribute) => attribute.type === 'JSXAttribute' && attribute.name.type === 'JSXIdentifier' && attribute.name.name === 'className',
  );
  if (attr === undefined || attr === null) return false;
  for (const leaf of classNameLeaves(attr)) {
    for (const token of leaf.value.split(/\s+/)) {
      if (token === 'hidden' || token.endsWith(':hidden') || token === 'sr-only') return true;
    }
  }
  return false;
}

function collectTopLevelFunctions(program) {
  const functions = [];
  for (const statement of program.body) {
    if (statement.type === 'FunctionDeclaration' && isFunctionNode(statement)) {
      functions.push(statement);
      continue;
    }
    if (statement.type === 'ExportDefaultDeclaration' && isFunctionNode(statement.declaration)) {
      functions.push(statement.declaration);
      continue;
    }
    if (statement.type === 'ExportNamedDeclaration' && statement.declaration !== null && isFunctionNode(statement.declaration)) {
      functions.push(statement.declaration);
      continue;
    }
    if (statement.type === 'ExportNamedDeclaration' && statement.declaration?.type === 'VariableDeclaration') {
      for (const declarator of statement.declaration.declarations) {
        if (declarator.init !== null && isFunctionNode(declarator.init)) functions.push(declarator.init);
      }
      continue;
    }
    if (statement.type === 'VariableDeclaration') {
      for (const declarator of statement.declarations) {
        if (declarator.init !== null && isFunctionNode(declarator.init)) functions.push(declarator.init);
      }
    }
  }
  return functions;
}

function extractCopy(expr) {
  const key = staticTranslationKey(expr);
  if (key !== null) return { identity: `t:${key}`, label: `t('${key}')`, node: expr };
  const literal = stringFromNode(expr);
  if (literal !== null) {
    const normalized = normalizeCopy(literal);
    if (!/[\p{L}\p{N}]/u.test(normalized)) return null;
    return { identity: `text:${normalized}`, label: normalized, node: expr };
  }
  return null;
}

function equalityConstraints(test) {
  const constraints = new Map();
  if (test === null || test === undefined || typeof test !== 'object') return constraints;
  if (test.type === 'BinaryExpression' && (test.operator === '===' || test.operator === '==')) {
    if (test.left.type === 'Identifier' && test.left.name !== undefined && test.right.type === 'Literal' && typeof test.right.value === 'string') {
      constraints.set(test.left.name, test.right.value);
    }
    if (test.right.type === 'Identifier' && test.left.type === 'Literal' && typeof test.left.value === 'string') {
      constraints.set(test.right.name, test.left.value);
    }
  }
  if (test.type === 'LogicalExpression') {
    for (const [key, value] of equalityConstraints(test.left)) constraints.set(key, value);
    for (const [key, value] of equalityConstraints(test.right)) constraints.set(key, value);
  }
  if (test.type === 'UnaryExpression' && test.operator === '!' && test.argument.type === 'Identifier') {
    constraints.set(test.argument.name, false);
  }
  return constraints;
}

function containsExitingStatement(node) {
  if (node === null || node === undefined || typeof node !== 'object') return false;
  if (node.type === 'ReturnStatement' || node.type === 'ThrowStatement') return true;
  if (node.type === 'BlockStatement') return node.body.some((statement) => containsExitingStatement(statement));
  if (node.type === 'IfStatement') {
    return containsExitingStatement(node.consequent) && (node.alternate === null || containsExitingStatement(node.alternate));
  }
  return false;
}

export default {
  meta: {
    type: 'problem',
    docs: {
      description: 'Disallow duplicate visible copy rendered in the same component.',
    },
    schema: [],
    messages: {
      duplicate: 'Visible copy {{label}} is rendered more than once in this component. Remove the redundant information or consolidate it.',
    },
  },
  create(context) {
    function analyzeFunction(fn) {
      const occurrences = [];
      let branchId = 0;

      function addOccurrence(copy, branches, constraints) {
        occurrences.push({ ...copy, branches, constraints });
      }

      function scanForJsx(node, branches, constraints) {
        if (node === null || node === undefined || typeof node !== 'object') return;
        if (Array.isArray(node)) {
          for (const item of node) scanForJsx(item, branches, constraints);
          return;
        }
        if (typeof node.type !== 'string') return;
        if (node.type === 'JSXElement') {
          handleElement(node, branches, constraints);
          return;
        }
        if (node.type === 'JSXFragment') {
          for (const child of node.children) handleChild(child, branches, constraints);
          return;
        }
        if (node.type === 'BlockStatement' || node.type === 'Program') {
          scanStatements(node.body, branches, constraints);
          return;
        }
        if (node.type === 'IfStatement') {
          branchId += 1;
          const id = branchId;
          const thenBranches = new Map(branches);
          thenBranches.set(id, 'then');
          const thenConstraints = new Map(constraints);
          for (const [key, value] of equalityConstraints(node.test)) thenConstraints.set(key, value);
          scanForJsx(node.consequent, thenBranches, thenConstraints);
          const elseBranches = new Map(branches);
          elseBranches.set(id, 'else');
          const elseConstraints = new Map(constraints);
          if (node.test.type === 'BinaryExpression' && (node.test.operator === '===' || node.test.operator === '==')) {
            for (const [key] of equalityConstraints(node.test)) elseConstraints.set(key, `!${String(constraints.get(key) ?? '')}`);
          }
          scanForJsx(node.alternate, elseBranches, elseConstraints);
          return;
        }
        if (node.type === 'ConditionalExpression' || node.type === 'LogicalExpression') {
          branchId += 1;
          const id = branchId;
          if (node.type === 'ConditionalExpression') {
            const consequentBranches = new Map(branches);
            consequentBranches.set(id, 'consequent');
            const consequentConstraints = new Map(constraints);
            for (const [key, value] of equalityConstraints(node.test)) consequentConstraints.set(key, value);
            scanForJsx(node.consequent, consequentBranches, consequentConstraints);
            const alternateBranches = new Map(branches);
            alternateBranches.set(id, 'alternate');
            scanForJsx(node.alternate, alternateBranches, constraints);
            return;
          }
          const logicalConstraints = new Map(constraints);
          for (const [key, value] of equalityConstraints(node.left)) logicalConstraints.set(key, value);
          scanForJsx(node.right, branches, logicalConstraints);
          return;
        }
        for (const key of Object.keys(node)) {
          if (SKIP_KEYS.has(key)) continue;
          const value = node[key];
          if (value !== null && typeof value === 'object') scanForJsx(value, branches, constraints);
        }
      }

      function scanStatements(statements, branches, constraints) {
        let currentBranches = branches;
        let currentConstraints = constraints;
        for (let index = 0; index < statements.length; index += 1) {
          const statement = statements[index];
          if (statement.type === 'IfStatement' && statement.alternate === null && containsExitingStatement(statement.consequent)) {
            branchId += 1;
            const id = branchId;
            const thenBranches = new Map(currentBranches);
            thenBranches.set(id, 'then');
            const thenConstraints = new Map(currentConstraints);
            for (const [key, value] of equalityConstraints(statement.test)) thenConstraints.set(key, value);
            scanForJsx(statement.consequent, thenBranches, thenConstraints);
            const elseBranches = new Map(currentBranches);
            elseBranches.set(id, 'else');
            const elseConstraints = new Map(currentConstraints);
            for (const [key] of equalityConstraints(statement.test)) elseConstraints.set(key, `!${String(currentConstraints.get(key) ?? '')}`);
            currentBranches = elseBranches;
            currentConstraints = elseConstraints;
            continue;
          }
          scanForJsx(statement, currentBranches, currentConstraints);
        }
      }

      function handleChild(child, branches, constraints) {
        if (child.type === 'JSXText') {
          const normalized = normalizeCopy(child.value);
          if (/[\p{L}\p{N}]/u.test(normalized)) {
            addOccurrence({ identity: `text:${normalized}`, label: normalized, node: child }, branches, constraints);
          }
          return;
        }
        if (child.type === 'JSXElement') {
          handleElement(child, branches, constraints);
          return;
        }
        if (child.type === 'JSXFragment') {
          for (const grandchild of child.children) handleChild(grandchild, branches, constraints);
          return;
        }
        if (child.type === 'JSXExpressionContainer') {
          handleChildExpression(child.expression, branches, constraints);
        }
      }

      function handleChildExpression(expr, branches, constraints) {
        if (expr === null || expr === undefined) return;
        if (expr.type === 'JSXElement') {
          handleElement(expr, branches, constraints);
          return;
        }
        if (expr.type === 'JSXFragment') {
          for (const child of expr.children) handleChild(child, branches, constraints);
          return;
        }
        if (expr.type === 'ConditionalExpression') {
          branchId += 1;
          const id = branchId;
          const consequentBranches = new Map(branches);
          consequentBranches.set(id, 'consequent');
          const consequentConstraints = new Map(constraints);
          for (const [key, value] of equalityConstraints(expr.test)) consequentConstraints.set(key, value);
          handleChildExpression(expr.consequent, consequentBranches, consequentConstraints);
          const alternateBranches = new Map(branches);
          alternateBranches.set(id, 'alternate');
          const alternateConstraints = new Map(constraints);
          for (const [key] of equalityConstraints(expr.test)) alternateConstraints.set(key, `!${String(constraints.get(key) ?? '')}`);
          handleChildExpression(expr.alternate, alternateBranches, alternateConstraints);
          return;
        }
        if (expr.type === 'LogicalExpression') {
          const logicalConstraints = new Map(constraints);
          for (const [key, value] of equalityConstraints(expr.left)) logicalConstraints.set(key, value);
          handleChildExpression(expr.right, branches, logicalConstraints);
          return;
        }
        if (expr.type === 'Literal' && (expr.value === null || typeof expr.value === 'boolean' || typeof expr.value === 'number')) return;
        const copy = extractCopy(expr);
        if (copy !== null) {
          addOccurrence(copy, branches, constraints);
          return;
        }
        scanForJsx(expr, branches, constraints);
      }

      function handleElement(element, branches, constraints) {
        const opening = element.openingElement;
        if (isHiddenClass(opening)) return;
        const elementName = getJsxName(opening.name);
        const isComponent = elementName !== null && /^[A-Z]/.test(elementName);
        for (const attribute of opening.attributes) {
          if (attribute.type !== 'JSXAttribute') continue;
          if (attribute.name.type !== 'JSXIdentifier' || !VISIBLE_PROPS.has(attribute.name.name)) continue;
          if (attribute.name.name === 'title' && (!isComponent || TOOLTIP_TITLE_ELEMENTS.has(elementName))) continue;
          if (attribute.value === null) continue;
          if (attribute.value.type === 'JSXExpressionContainer') handleChildExpression(attribute.value.expression, branches, constraints);
          else if (attribute.value.type === 'Literal') {
            const normalized = normalizeCopy(String(attribute.value.value));
            if (/[\p{L}\p{N}]/u.test(normalized)) {
              addOccurrence({ identity: `text:${normalized}`, label: normalized, node: attribute.value }, branches, constraints);
            }
          }
        }
        for (const child of element.children) handleChild(child, branches, constraints);
      }

      scanForJsx(fn.body, new Map(), new Map());

      const groups = new Map();
      for (const occurrence of occurrences) {
        const existing = groups.get(occurrence.identity);
        if (existing === undefined) groups.set(occurrence.identity, [occurrence]);
        else existing.push(occurrence);
      }
      for (const group of groups.values()) {
        if (group.length < 2) continue;
        for (let index = 1; index < group.length; index += 1) {
          const current = group[index];
          let exclusiveWithEarlier = true;
          for (let earlier = 0; earlier < index; earlier += 1) {
            if (!areMutuallyExclusive(group[earlier], current)) {
              exclusiveWithEarlier = false;
              break;
            }
          }
          if (exclusiveWithEarlier) continue;
          context.report({ node: current.node, messageId: 'duplicate', data: { label: current.label } });
        }
      }
    }

    function areMutuallyExclusive(first, second) {
      for (const [id, branch] of first.branches) {
        const otherBranch = second.branches.get(id);
        if (otherBranch !== undefined && otherBranch !== branch) return true;
      }
      for (const [name, value] of first.constraints) {
        if (second.constraints.has(name) && second.constraints.get(name) !== value) return true;
      }
      return false;
    }

    return {
      Program(program) {
        for (const fn of collectTopLevelFunctions(program)) analyzeFunction(fn);
      },
    };
  },
};
