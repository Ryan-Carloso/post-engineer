import {
  attrString,
  getJsxAttribute,
  getJsxName,
  hasJsxAttribute,
  normalizeCopy,
  staticTranslationKey,
  stringFromNode,
  walk,
} from './helpers.mjs';

const CONTROL_TAGS = new Set(['input', 'textarea', 'select']);
const INTERACTIVE_TAGS = new Set(['button', 'a', 'Link', 'Button', 'TabsTrigger', 'SheetTrigger', 'DialogTrigger', 'DropdownMenuItem']);
const INTERACTIVE_ROLES = new Set(['button', 'link', 'tab', 'menuitem', 'option', 'checkbox', 'radio', 'switch']);
const NON_INTERACTIVE_TAGS = new Set(['div', 'span', 'li', 'tr', 'td', 'th', 'section', 'article', 'p', 'header', 'footer', 'ul', 'ol', 'nav', 'main', 'aside']);
const NAMING_TAGS = new Set(['label', 'FieldLabel']);

function hasNonEmptyAttr(opening, name) {
  const attr = getJsxAttribute(opening, name);
  if (attr === null) return false;
  if (attr.value === null) return false;
  if (attr.value.type === 'Literal') return typeof attr.value.value === 'string' && attr.value.value.trim().length > 0;
  return true;
}

function copyIdentity(node) {
  if (node === null || node === undefined) return null;
  if (node.type === 'JSXExpressionContainer') return copyIdentity(node.expression);
  const key = staticTranslationKey(node);
  if (key !== null) return `t:${key}`;
  const text = stringFromNode(node);
  if (text !== null) {
    const normalized = normalizeCopy(text);
    return normalized.length === 0 ? null : `text:${normalized}`;
  }
  return null;
}

function isHiddenInput(opening, name) {
  return name === 'input' && attrString(opening, 'type') === 'hidden';
}

function isAsChild(opening) {
  const attr = getJsxAttribute(opening, 'asChild');
  if (attr === null) return false;
  if (attr.value === null) return true;
  if (attr.value.type === 'Literal') return attr.value.value === true || attr.value.value === 'true';
  if (attr.value.type === 'JSXExpressionContainer') {
    const expr = attr.value.expression;
    if (expr.type === 'Literal') {
      if (typeof expr.value === 'string') return expr.value !== '' && expr.value !== 'false';
      return Boolean(expr.value);
    }
    return true;
  }
  return false;
}

function isAriaHidden(opening) {
  const attr = getJsxAttribute(opening, 'aria-hidden');
  if (attr === null) return false;
  if (attr.value === null) return true;
  if (attr.value.type === 'Literal') {
    return attr.value.value === true || attr.value.value === 'true' || attr.value.value === 1 || attr.value.value === '1';
  }
  if (attr.value.type === 'JSXExpressionContainer') {
    const expr = attr.value.expression;
    if (expr.type === 'Literal') {
      return expr.value === true || expr.value === 'true' || expr.value === 1 || expr.value === '1';
    }
    if (expr.type === 'TemplateLiteral' && expr.expressions.length === 0) {
      const text = expr.quasis.map((quasi) => quasi.value.cooked ?? quasi.value.raw).join('');
      return text === 'true' || text === '1';
    }
    return true;
  }
  return false;
}

function containsControl(element) {
  for (const child of element.children) {
    if (child.type !== 'JSXElement' && child.type !== 'JSXFragment') continue;
    if (child.type === 'JSXElement') {
      const name = getJsxName(child.openingElement.name);
      if (name !== null && (CONTROL_TAGS.has(name) || name === 'SelectField')) return true;
    }
    if (containsControl(child)) return true;
  }
  return false;
}

function collectLabelIdentities(element) {
  const identities = new Set();
  for (const child of element.children) {
    if (child.type === 'JSXText') {
      const normalized = normalizeCopy(child.value);
      if (normalized.length > 0) identities.add(`text:${normalized}`);
      continue;
    }
    if (child.type === 'JSXExpressionContainer') {
      const identity = copyIdentity(child);
      if (identity !== null) identities.add(identity);
      continue;
    }
    if (child.type === 'JSXElement') {
      const name = getJsxName(child.openingElement.name);
      if (name !== null && (CONTROL_TAGS.has(name) || name === 'SelectField')) continue;
      for (const identity of collectLabelIdentities(child)) identities.add(identity);
    }
  }
  return identities;
}

function hasAccessibleChildText(element) {
  for (const child of element.children) {
    if (child.type === 'JSXText') {
      if (normalizeCopy(child.value).length > 0) return true;
      continue;
    }
    if (child.type === 'JSXExpressionContainer') {
      const expr = child.expression;
      if (expr === null || expr === undefined) continue;
      if (expr.type === 'Literal') {
        if (expr.value === null || expr.value === undefined || expr.value === false) continue;
        if (typeof expr.value === 'string' && normalizeCopy(expr.value).length === 0) continue;
        if (typeof expr.value === 'string' || typeof expr.value === 'number') return true;
        continue;
      }
      if (expr.type === 'TemplateLiteral') {
        if (expr.expressions.length > 0) return true;
        if (normalizeCopy(expr.quasis.map((quasi) => quasi.value.cooked ?? quasi.value.raw).join('')).length > 0) return true;
        continue;
      }
      return true;
    }
    if (child.type === 'JSXElement') {
      const name = getJsxName(child.openingElement.name);
      if (hasNonEmptyAttr(child.openingElement, 'aria-label')) return true;
      if (name === 'img' && hasNonEmptyAttr(child.openingElement, 'alt')) return true;
      if (name === 'svg') {
        const hasTitle = child.children.some((grandchild) => grandchild.type === 'JSXElement' && getJsxName(grandchild.openingElement.name) === 'title');
        if (hasTitle) return true;
        continue;
      }
      if (hasAccessibleChildText(child)) return true;
    }
    if (child.type === 'JSXFragment') {
      if (hasAccessibleChildText(child)) return true;
    }
  }
  return false;
}

export default {
  meta: {
    type: 'problem',
    docs: {
      description: 'Enforce accessible names, label associations, keyboard semantics and no nested interactive elements.',
    },
    schema: [],
    messages: {
      inputName: 'Form control has no accessible name. Reference it with FieldLabel htmlFor/id, wrap it in a label, or add aria-label.',
      multipleLabels: 'Form control has multiple labels. Use either a visible associated label or aria-label, not both.',
      redundantPlaceholder: 'The placeholder repeats the field label. Keep a single label and use a hint only when it adds information.',
      labelUnassociated: 'FieldLabel must wrap its control or reference it with htmlFor.',
      labelMissingControl: 'FieldLabel htmlFor="{{id}}" has no matching control id in this file.',
      interactiveName: 'Interactive element "{{name}}" has no accessible name. Add visible text or aria-label.',
      nestedInteractive: 'Nested interactive element: "{{child}}" is inside "{{parent}}". Use a single semantic control.',
      clickableSemantics: 'Click handler on non-interactive "{{tag}}" is not keyboard accessible. Use a button or link instead.',
      clickableKeyboard: 'Element with role "{{role}}" needs tabIndex and a keyboard handler.',
    },
  },
  create(context) {
    const labelIdentitiesById = new Map();
    const controlIds = new Set();

    function attrKey(opening, name) {
      const attr = getJsxAttribute(opening, name);
      if (attr === null || attr.value === null) return null;
      if (attr.value.type === 'Literal' && typeof attr.value.value === 'string') return attr.value.value;
      if (attr.value.type === 'JSXExpressionContainer') return context.sourceCode.getText(attr.value.expression);
      return null;
    }

    walk(context.sourceCode.ast, (node) => {
      if (node.type !== 'JSXElement') return;
      const name = getJsxName(node.openingElement.name);
      if (name === null) return;
      if (CONTROL_TAGS.has(name) || name === 'SelectField') {
        const id = attrKey(node.openingElement, 'id');
        if (id !== null && id.length > 0) controlIds.add(id);
      }
      if (!NAMING_TAGS.has(name)) return;
      const htmlFor = attrKey(node.openingElement, 'htmlFor');
      if (htmlFor === null || htmlFor.length === 0) return;
      const identities = collectLabelIdentities(node);
      if (!labelIdentitiesById.has(htmlFor)) labelIdentitiesById.set(htmlFor, new Set());
      const target = labelIdentitiesById.get(htmlFor);
      for (const identity of identities) target.add(identity);
    });

    const elementStack = [];

    function nearestLabelElement() {
      for (let index = elementStack.length - 1; index >= 0; index -= 1) {
        if (NAMING_TAGS.has(elementStack[index].name)) return elementStack[index].element;
      }
      return null;
    }

    function nearestInteractiveAncestor() {
      for (let index = elementStack.length - 1; index >= 0; index -= 1) {
        const entry = elementStack[index];
        if (entry.interactive) return entry.name;
      }
      return null;
    }

    return {
      JSXElement(node) {
        const opening = node.openingElement;
        const name = getJsxName(opening.name);
        if (name === null) return;
        const interactive = INTERACTIVE_TAGS.has(name) && !isAsChild(opening);

        if (interactive) {
          const parentInteractive = nearestInteractiveAncestor();
          if (parentInteractive !== null) {
            context.report({ node: opening, messageId: 'nestedInteractive', data: { child: name, parent: parentInteractive } });
          }
        }

        if (CONTROL_TAGS.has(name) && !isHiddenInput(opening, name)) {
          const id = attrKey(opening, 'id');
          const hasLabelForId = id !== null && labelIdentitiesById.has(id);
          const wrappedLabel = nearestLabelElement();
          const ariaLabel = hasNonEmptyAttr(opening, 'aria-label');
          const ariaLabelledBy = hasNonEmptyAttr(opening, 'aria-labelledby');
          const title = hasNonEmptyAttr(opening, 'title');
          const hasVisibleLabel = hasLabelForId || wrappedLabel !== null;
          const ariaHidden = isAriaHidden(opening);
          if (!hasVisibleLabel && !ariaLabel && !ariaLabelledBy && !title && !ariaHidden) {
            context.report({ node: opening, messageId: 'inputName' });
          }
          if (ariaLabel && hasVisibleLabel) {
            context.report({ node: opening, messageId: 'multipleLabels' });
          }
          const placeholder = hasJsxAttribute(opening, 'placeholder');
          if (placeholder) {
            const placeholderAttr = getJsxAttribute(opening, 'placeholder');
            const placeholderIdentity = copyIdentity(placeholderAttr.value);
            if (placeholderIdentity !== null) {
              const labelIdentities = new Set();
              if (hasLabelForId) {
                for (const identity of labelIdentitiesById.get(id) ?? []) labelIdentities.add(identity);
              }
              if (wrappedLabel !== null) {
                for (const identity of collectLabelIdentities(wrappedLabel)) labelIdentities.add(identity);
              }
              if (ariaLabel) {
                const ariaAttr = getJsxAttribute(opening, 'aria-label');
                const ariaIdentity = copyIdentity(ariaAttr.value);
                if (ariaIdentity !== null) labelIdentities.add(ariaIdentity);
              }
              if (labelIdentities.has(placeholderIdentity)) {
                context.report({ node: placeholderAttr, messageId: 'redundantPlaceholder' });
              }
            }
          }
        }

        if (name === 'FieldLabel') {
          const htmlForAttr = getJsxAttribute(opening, 'htmlFor');
          if (htmlForAttr === null) {
            if (!containsControl(node)) {
              context.report({ node: opening, messageId: 'labelUnassociated' });
            }
          } else {
            const htmlFor = attrKey(opening, 'htmlFor');
            if (htmlFor !== null && htmlFor.length > 0 && !controlIds.has(htmlFor)) {
              context.report({ node: htmlForAttr, messageId: 'labelMissingControl', data: { id: htmlFor } });
            }
          }
        }

        if (INTERACTIVE_TAGS.has(name)) {
          const hasSpread = opening.attributes.some((attribute) => attribute.type === 'JSXSpreadAttribute');
          const hasName = hasNonEmptyAttr(opening, 'aria-label')
            || hasNonEmptyAttr(opening, 'aria-labelledby')
            || hasAccessibleChildText(node)
            || hasSpread;
          if (!hasName) {
            context.report({ node: opening, messageId: 'interactiveName', data: { name } });
          }
        }

        if (NON_INTERACTIVE_TAGS.has(name)) {
          const clickHandler = getJsxAttribute(opening, 'onClick')
            ?? getJsxAttribute(opening, 'onMouseDown')
            ?? getJsxAttribute(opening, 'onDoubleClick');
          if (clickHandler !== null) {
            const role = attrString(opening, 'role');
            if (role !== 'presentation' && role !== 'none') {
              if (role === null || !INTERACTIVE_ROLES.has(role)) {
                context.report({ node: clickHandler, messageId: 'clickableSemantics', data: { tag: name } });
              } else {
                const hasTabIndex = getJsxAttribute(opening, 'tabIndex') !== null;
                const hasKeyDown = getJsxAttribute(opening, 'onKeyDown') !== null;
                if (!hasTabIndex || !hasKeyDown) {
                  context.report({ node: opening, messageId: 'clickableKeyboard', data: { role } });
                }
              }
            }
          }
        }

        elementStack.push({ name, element: node, interactive });
      },
      'JSXElement:exit'() {
        elementStack.pop();
      },
    };
  },
};
