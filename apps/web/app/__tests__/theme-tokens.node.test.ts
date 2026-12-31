import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findRepoRoot } from '@/test/repo-root';

const webRoot = join(findRepoRoot(import.meta.url), 'apps', 'web');
const css = readFileSync(join(webRoot, 'app', 'globals.css'), 'utf8');

function block(selector: string): string {
  const start = css.indexOf(`${selector} {`);
  expect(start).toBeGreaterThanOrEqual(0);
  return css.slice(start, css.indexOf('\n}', start));
}

function vars(body: string): string[] {
  return [...body.matchAll(/^\s*(--[a-z0-9-]+):/gm)].map((m) => m[1]);
}

function tokenValues(body: string): Map<string, string> {
  return new Map([...body.matchAll(/^\s*(--[a-z0-9-]+):\s*([^;]+);/gm)].map((m) => [m[1], m[2].trim()]));
}

function rgb(hex: string): { r: number; g: number; b: number } {
  const raw = /^#([0-9a-f]{6})$/i.exec(hex);
  if (raw === null) throw new Error(`not a hex colour: ${hex}`);
  const at = (start: number): number => Number.parseInt(raw[1].slice(start, start + 2), 16);
  return { r: at(0), g: at(2), b: at(4) };
}

function luminance(hex: string): number {
  const { r, g, b } = rgb(hex);
  const channel = (value: number): number => {
    const scaled = value / 255;
    return scaled <= 0.03928 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrast(a: string, b: string): number {
  const first = luminance(a);
  const second = luminance(b);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

const THEME_INVARIANT = new Set([
  '--harbor-blue',
  '--signal-coral',
  '--live-mint',
  '--provider-youtube',
  '--provider-instagram',
  '--provider-bluesky',
  '--provider-linkedin',
  '--provider-facebook',
  '--provider-pinterest',
  '--provider-telegram',
  '--provider-tumblr',
  '--provider-wordpress',
  '--provider-blogger',
  '--provider-mastodon',
  '--provider-hashnode',
  '--provider-kick',
  '--agent-claude',
  '--agent-openai',
  '--agent-meta',
  '--agent-tile',
  '--whatsapp',
  '--whatsapp-hover',
  '--pipeline-ideas',
  '--pipeline-script',
  '--pipeline-generate',
  '--pipeline-review',
  '--pipeline-edit',
  '--pipeline-custom',
  '--pipeline-schedule',
]);

describe('theme tokens', () => {
  const light = vars(block(':root'));
  const dark = new Set(vars(block('.dark')));

  it('defines every light token in the dark set unless it is a brand constant', () => {
    const missing = light.filter((name) => !dark.has(name) && !THEME_INVARIANT.has(name));
    expect(missing).toEqual([]);
  });

  it('does not define a dark token without a light counterpart', () => {
    const lightSet = new Set(light);
    expect([...dark].filter((name) => !lightSet.has(name))).toEqual([]);
  });

  it('defines the popover tokens in both themes and maps them in @theme', () => {
    expect(light).toContain('--popover');
    expect(light).toContain('--popover-foreground');
    expect([...dark]).toContain('--popover');
    expect([...dark]).toContain('--popover-foreground');
    const theme = block('@theme inline');
    expect(theme).toContain('--color-popover: var(--popover)');
    expect(theme).toContain('--color-popover-foreground: var(--popover-foreground)');
  });

  it('maps every @theme color to a variable defined in :root', () => {
    const theme = block('@theme inline');
    const refs = [...theme.matchAll(/--color-[a-z-]+:\s*var\((--[a-z0-9-]+)\)/g)].map((m) => m[1]);
    expect(refs.length).toBeGreaterThan(20);
    const lightSet = new Set(light);
    expect(refs.filter((name) => !lightSet.has(name))).toEqual([]);
  });

  it('keeps no literal colors in @theme, borders or outlines', () => {
    expect(block('@theme inline')).not.toMatch(/--color-[a-z-]+:\s*#/);
    expect(css).not.toMatch(/border-color:\s*#/);
    expect(css).not.toMatch(/outline-color:\s*#/);
  });

  it('keeps the base border color inside @layer base so border-* utilities can override it', () => {
    expect(block('@layer base')).toContain('border-color: var(--border)');
    expect(css.match(/border-color:\s*var\(--border\)/g)).toHaveLength(1);
  });

  it.each([':root', '.dark'])('keeps the neutral event colour cool and readable on the card in %s', (selector) => {
    const tokens = tokenValues(block(selector));
    const card = tokens.get('--card');
    const text = tokens.get('--event-gray');
    const border = tokens.get('--event-gray-border');
    const fill = tokens.get('--event-gray-bg');
    expect(card).toBeDefined();
    expect(text).toBeDefined();
    expect(border).toBeDefined();
    expect(fill).toBeDefined();
    if (card === undefined || text === undefined || border === undefined || fill === undefined) return;
    for (const neutral of [text, border, fill]) expect(rgb(neutral).b).toBeGreaterThan(rgb(neutral).r);
    expect(contrast(text, card)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(border, card)).toBeGreaterThanOrEqual(3);
  });

  it('defines the solid destructive fill in both themes and maps it in @theme', () => {
    expect(light).toContain('--destructive-solid');
    expect([...dark]).toContain('--destructive-solid');
    expect(block('@theme inline')).toContain('--color-destructive-solid: var(--destructive-solid)');
  });

  it('keeps the dark destructive a true red, not a pastel salmon', () => {
    const tokens = tokenValues(block('.dark'));
    const destructive = tokens.get('--destructive');
    expect(destructive).toBeDefined();
    if (destructive === undefined) return;
    const { r, g, b } = rgb(destructive);
    expect(r).toBeGreaterThanOrEqual(240);
    expect(g).toBeLessThan(100);
    expect(b).toBeLessThan(100);
    expect(r - g).toBeGreaterThan(150);
  });

  it.each([':root', '.dark'])('keeps white text readable on the solid destructive fill in %s', (selector) => {
    const tokens = tokenValues(block(selector));
    const solid = tokens.get('--destructive-solid');
    const hover = tokens.get('--destructive-hover');
    const foreground = tokens.get('--destructive-foreground');
    expect(solid).toBeDefined();
    expect(hover).toBeDefined();
    expect(foreground).toBe('#ffffff');
    if (solid === undefined || hover === undefined || foreground === undefined) return;
    expect(contrast(foreground, solid)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(foreground, hover)).toBeGreaterThanOrEqual(4.5);
  });

  it('keeps dark destructive text readable on the card and the soft fill', () => {
    const tokens = tokenValues(block('.dark'));
    const destructive = tokens.get('--destructive');
    const card = tokens.get('--card');
    const soft = tokens.get('--destructive-soft');
    expect(destructive).toBeDefined();
    expect(card).toBeDefined();
    expect(soft).toBeDefined();
    if (destructive === undefined || card === undefined || soft === undefined) return;
    expect(contrast(destructive, card)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(destructive, soft)).toBeGreaterThanOrEqual(4.5);
  });

  it('keeps the dark error red distinct from the brand coral', () => {
    const tokens = tokenValues(block('.dark'));
    const destructive = tokens.get('--destructive');
    const brand = tokens.get('--brand');
    expect(destructive).toBeDefined();
    expect(brand).toBeDefined();
    if (destructive === undefined || brand === undefined) return;
    expect(rgb(destructive).g).toBeLessThan(rgb(brand).g - 25);
  });
});

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sourceFiles(path);
    return entry.name.endsWith('.tsx') ? [path] : [];
  });
}

const BRAND_FIXED = ['agent-logos.tsx', 'whatsapp-button.tsx'];

describe('shared UI uses theme tokens only', () => {
  const files = sourceFiles(join(webRoot, 'components', 'ui')).filter(
    (f) => !BRAND_FIXED.some((name) => f.endsWith(name)),
  );

  it('scans the shared UI files', () => {
    expect(files.length).toBeGreaterThan(10);
  });

  it.each(files)('%s has no fixed light-only colors', (file) => {
    const source = readFileSync(file, 'utf8');
    expect(source).not.toMatch(/\bbg-white\b/);
    expect(source).not.toMatch(/\b(?:bg|text|border|ring|divide)-(?:neutral|slate|gray|zinc)-\d/);
    expect(source).not.toMatch(/\b(?:bg|text|border|ring|divide|from|to|via)-\[#[0-9a-fA-F]{3,8}\]/);
  });
});

const INVERTING_FILL = /(?<![\w:-])bg-(?:ink|accent|primary)(?![\w/-])/;
const LITERAL_WHITE_TEXT = /(?<![\w-])text-white(?![\w/-])/;

function allSourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' || entry.name === 'node_modules' ? [] : allSourceFiles(path);
    return entry.name.endsWith('.tsx') ? [path] : [];
  });
}

describe('inverting fills use text-on-ink', () => {
  const files = ['app', 'components', 'lib'].flatMap((dir) => allSourceFiles(join(webRoot, dir)));

  it('scans the app, components and lib sources', () => {
    expect(files.length).toBeGreaterThan(50);
  });

  it('has no text-white on a bg-ink / bg-accent / bg-primary element', () => {
    const offenders = files.flatMap((file) =>
      readFileSync(file, 'utf8')
        .split('\n')
        .map((line, index) => ({ file, line: index + 1, text: line }))
        .filter(({ text }) => INVERTING_FILL.test(text) && LITERAL_WHITE_TEXT.test(text))
        .map(({ file: f, line }) => `${f.replace(webRoot, '')}:${line}`),
    );
    expect(offenders).toEqual([]);
  });

  it('keeps dark code panels on the always-dark bg-code token', () => {
    const offenders = files
      .filter((file) => {
        const source = readFileSync(file, 'utf8');
        return source.includes('border-white/10') && !source.includes('bg-code');
      })
      .map((file) => file.replace(webRoot, ''));
    expect(offenders).toEqual([]);
  });

  it('keeps no fixed hex hover on the destructive buttons', () => {
    const detail = readFileSync(join(webRoot, 'app', '(main)', 'posts', '[id]', 'page.tsx'), 'utf8');
    expect(detail.includes('hover:bg-[#')).toBe(false);
  });
});

const LIGHT_ONLY_PALETTE =
  /(?<![\w-])(?:bg-(?:red|emerald|green|amber|blue|sky|violet|purple|pink)-(?:50|100)|text-(?:red|emerald|green|amber|blue|sky|violet|purple|pink)-(?:600|700|800|900|950)|border-(?:red|emerald|green|amber|blue|sky|violet|purple|pink)-(?:200|300))(?![\w-])/;

describe('status colors use tokens, not the light-only palette', () => {
  const files = ['app', 'components', 'lib'].flatMap((dir) => allSourceFiles(join(webRoot, dir)));

  it('has no pastel palette backgrounds, dark palette text or palette borders', () => {
    const offenders = files.filter((file) => LIGHT_ONLY_PALETTE.test(readFileSync(file, 'utf8'))).map((f) => f.replace(webRoot, ''));
    expect(offenders).toEqual([]);
  });

  it('keeps overlays on bg-scrim, never an inverting ink alpha', () => {
    const offenders = files.filter((file) => /(?<![\w-])bg-ink\/\d+/.test(readFileSync(file, 'utf8'))).map((f) => f.replace(webRoot, ''));
    expect(offenders).toEqual([]);
  });
});
