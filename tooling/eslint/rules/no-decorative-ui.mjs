const FORBIDDEN_ICONS = new Set([
  'IconSparkles',
  'SparklesIcon',
  'Sparkles',
  'Wand2',
  'WandSparkles',
  'Sparkle',
]);

const NEUTRAL_LEFT_BORDER = new Set([
  'border-l-line',
  'border-l-hairline',
  'border-l-border',
  'border-l-input',
  'border-l-transparent',
  'border-l-current',
]);

const THICK_LEFT_BORDER = /^border-l-(?:[2-9]|\d{2,}|\[[^\]]+\])$/;
const COLORED_BORDER = /^border-(?!0\b|l\b|r\b|t\b|b\b|x\b|y\b|line\b|hairline\b|border\b|input\b|transparent\b|current\b|collapsed\b)(?:[a-z-]+-\d{2,3}|brand|destructive|success|warning|info|primary|accent|foreground|secondary)$/;
const COLORED_LEFT_BORDER = /^border-l-(?!(?:line|hairline|border|input|transparent|current)$)(?:[a-z-]+-\d{2,3}|brand|destructive|success|warning|info|primary|accent|foreground|secondary)$/;

const GRADIENT_CLASS = /(?<![\w-])bg-(?:gradient|linear|radial|conic)(?:-[a-z0-9-]+)?/;
const GRADIENT_FUNCTION = /(?:linear|radial|conic)-gradient\s*\(/;
const DECORATIVE_ANIMATION = /\banimate-(?:pulse|ping|bounce|wiggle|shimmer|glow|float)\b|\banimate-\[[^\]]+\]/;
const DECORATIVE_BLUR = /\bblur-(?:2xl|3xl)\b/;

export default {
  meta: {
    type: 'problem',
    docs: {
      description: 'Disallow decorative UI: gradients, glows, pulse animations, colored left-border highlights and sparkle icons.',
    },
    schema: [],
    messages: {
      icon: 'Decorative icon "{{name}}" is prohibited. Use a quiet, functional icon or remove it.',
      gradient: 'Gradients are prohibited. Use a flat design token background.',
      animation: 'Decorative animation is prohibited. Only functional motion (for example animate-spin) is allowed.',
      glow: 'Decorative glow/blur effects are prohibited.',
      leftBorder: 'Colored left-border highlights are prohibited. Use a Card, Note or neutral spacing instead.',
    },
  },
  create(context) {
    const reported = new Set();

    function reportOnce(key, node, messageId, data) {
      if (reported.has(key)) return;
      reported.add(key);
      context.report({ node, messageId, data });
    }

    function checkString(value, node) {
      if (GRADIENT_FUNCTION.test(value)) {
        reportOnce(`gradient-fn:${node.range?.[0]}`, node, 'gradient');
      }
      if (GRADIENT_CLASS.test(value)) {
        reportOnce(`gradient:${node.range?.[0]}`, node, 'gradient');
      }
      if (DECORATIVE_ANIMATION.test(value)) {
        reportOnce(`animation:${node.range?.[0]}`, node, 'animation');
      }
      if (DECORATIVE_BLUR.test(value)) {
        reportOnce(`glow:${node.range?.[0]}`, node, 'glow');
      }
      const tokens = value.split(/\s+/).filter(Boolean);
      let thickLeft = false;
      let coloredBorderPresent = false;
      for (const token of tokens) {
        const base = token.includes(':') ? token.slice(token.lastIndexOf(':') + 1) : token;
        if (THICK_LEFT_BORDER.test(base)) thickLeft = true;
        if (COLORED_BORDER.test(base)) coloredBorderPresent = true;
        if (COLORED_LEFT_BORDER.test(base)) {
          reportOnce(`left-border:${node.range?.[0]}:${base}`, node, 'leftBorder');
        }
      }
      if (thickLeft && coloredBorderPresent) {
        reportOnce(`left-border-thick:${node.range?.[0]}`, node, 'leftBorder');
      }
    }

    return {
      ImportSpecifier(node) {
        if (node.imported.type === 'Identifier' && FORBIDDEN_ICONS.has(node.imported.name)) {
          reportOnce(`icon-import:${node.range?.[0]}`, node, 'icon', { name: node.imported.name });
        }
      },
      JSXOpeningElement(node) {
        if (node.name.type === 'JSXIdentifier' && FORBIDDEN_ICONS.has(node.name.name)) {
          reportOnce(`icon-jsx:${node.range?.[0]}`, node, 'icon', { name: node.name.name });
        }
      },
      Literal(node) {
        if (typeof node.value === 'string') checkString(node.value, node);
      },
      TemplateElement(node) {
        checkString(node.value.cooked ?? node.value.raw, node);
      },
      JSXText(node) {
        checkString(node.value, node);
      },
    };
  },
};
