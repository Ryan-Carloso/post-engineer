const ARBITRARY_COLOR = /(?<![\w-])(?:bg|text|border|ring|from|via|to|fill|stroke|outline|decoration|divide)-\[[^\]]+\]/g;
const COLOR_VALUE = /(?:#|rgba?\(|hsla?\(|oklch\(|color-mix\(|var\()/;
const ARBITRARY_TYPOGRAPHY = /(?<![\w-])(?:text-\[\d+(?:\.\d+)?(?:px|rem|em|ch)\]|leading-\[[^\]]+\]|tracking-\[[^\]]+\])/g;
const ARBITRARY_SPACING = /(?<![\w-])(?:p|px|py|pt|pb|pl|pr|m|mx|my|mt|mb|ml|mr|gap|gap-x|gap-y|space-x|space-y)-\[[^\]]+\]/g;
const FUNCTIONAL_VALUE = /^\[(?:env|var|calc|clamp|min|max)\(/;
const INLINE_COLOR_VALUE = /(?:#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\()/;
const COLOR_STYLE_KEYS = new Set([
  'color',
  'backgroundColor',
  'borderColor',
  'borderTopColor',
  'borderRightColor',
  'borderBottomColor',
  'borderLeftColor',
  'fill',
  'stroke',
]);
const MONO_TAGS = new Set(['code', 'pre', 'kbd', 'samp', 'input', 'textarea']);

function enclosingJsxTags(node) {
  const tags = [];
  let current = node.parent;
  while (current !== undefined && current !== null) {
    if (current.type === 'JSXElement') {
      const name = current.openingElement.name;
      if (name.type === 'JSXIdentifier') tags.push(name.name);
    }
    current = current.parent;
  }
  return tags;
}

export default {
  meta: {
    type: 'problem',
    docs: {
      description: 'Enforce design tokens for colors, typography and spacing, and restrict monospace typography to machine-readable content.',
    },
    schema: [],
    messages: {
      color: 'Arbitrary color value "{{token}}" bypasses the design tokens. Use a token utility from globals.css.',
      typography: 'Arbitrary typography value "{{token}}" bypasses the type scale. Use a Tailwind text/leading/tracking token.',
      spacing: 'Arbitrary spacing value "{{token}}" bypasses the spacing scale. Use a Tailwind spacing token.',
      inlineColor: 'Inline color "{{value}}" bypasses the design tokens. Use a CSS variable token.',
      mono: 'font-mono is restricted to machine-readable content (code, pre, kbd, samp, form fields or tabular numbers).',
    },
  },
  create(context) {
    function inspectString(value, node) {
      if (typeof value !== 'string') return;
      const seen = new Set();
      const patterns = [
        [ARBITRARY_COLOR, 'color'],
        [ARBITRARY_TYPOGRAPHY, 'typography'],
        [ARBITRARY_SPACING, 'spacing'],
      ];
      for (const [pattern, messageId] of patterns) {
        pattern.lastIndex = 0;
        let match = pattern.exec(value);
        while (match !== null) {
          const token = match[0];
          if (!seen.has(token)) {
            const skip = messageId === 'color' && !COLOR_VALUE.test(token);
            const skipSpacing = messageId === 'spacing' && FUNCTIONAL_VALUE.test(token.slice(token.indexOf('[')));
            if (!skip && !skipSpacing) {
              seen.add(token);
              context.report({ node, messageId, data: { token } });
            }
          }
          match = pattern.exec(value);
        }
      }
    }

    function checkStyleNode(styleValue) {
      if (styleValue === null || styleValue === undefined) return;
      if (styleValue.type === 'JSXExpressionContainer') {
        checkStyleNode(styleValue.expression);
        return;
      }
      if (styleValue.type !== 'ObjectExpression') return;
      for (const property of styleValue.properties) {
        if (property.type !== 'Property') continue;
        let key = null;
        if (property.key.type === 'Identifier') key = property.key.name;
        if (property.key.type === 'Literal' && typeof property.key.value === 'string') key = property.key.value;
        if (key === null || !COLOR_STYLE_KEYS.has(key)) continue;
        const value = property.value;
        if (value.type === 'Literal' && typeof value.value === 'string' && INLINE_COLOR_VALUE.test(value.value)) {
          context.report({ node: value, messageId: 'inlineColor', data: { value: value.value } });
        }
      }
    }

    return {
      JSXOpeningElement(node) {
        const name = node.name.type === 'JSXIdentifier' ? node.name.name : null;
        if (name === null) return;
        const classNameAttr = node.attributes.find(
          (attr) => attr.type === 'JSXAttribute' && attr.name.type === 'JSXIdentifier' && attr.name.name === 'className',
        );
        if (classNameAttr === undefined || classNameAttr === null) return;
        const tokens = [];
        const visit = (value) => {
          if (value === null || value === undefined || typeof value !== 'object') return;
          if (Array.isArray(value)) {
            value.forEach(visit);
            return;
          }
          if (value.type === 'Literal' && typeof value.value === 'string') {
            tokens.push(...value.value.split(/\s+/));
            return;
          }
          if (value.type === 'TemplateElement') {
            tokens.push(...(value.value.cooked ?? value.value.raw).split(/\s+/));
            return;
          }
          for (const key of Object.keys(value)) {
            if (key === 'parent' || key === 'loc' || key === 'range') continue;
            const child = value[key];
            if (child !== null && typeof child === 'object') visit(child);
          }
        };
        visit(classNameAttr.value);
        const baseTokens = tokens.filter(Boolean).map((token) => {
          const idx = token.lastIndexOf(':');
          let base = idx === -1 ? token : token.slice(idx + 1);
          while (base.startsWith('!')) base = base.slice(1);
          return base;
        });
        if (!baseTokens.includes('font-mono')) return;
        if (MONO_TAGS.has(name) || baseTokens.includes('tabular-nums')) return;
        if (enclosingJsxTags(node).some((tag) => MONO_TAGS.has(tag))) return;
        context.report({ node, messageId: 'mono' });
      },
      JSXAttribute(node) {
        if (node.name.type === 'JSXIdentifier' && node.name.name === 'style') {
          checkStyleNode(node.value);
        }
      },
      Literal(node) {
        if (typeof node.value === 'string') inspectString(node.value, node);
      },
      TemplateElement(node) {
        inspectString(node.value.cooked ?? node.value.raw, node);
      },
    };
  },
};
