import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import designSystemPlugin from '../index.mjs';

const requireWeb = createRequire(fileURLToPath(new URL('../../../apps/web/package.json', import.meta.url)));
const { Linter } = requireWeb('eslint');

function lint(ruleName, code, filename = 'app/example.jsx') {
  const linter = new Linter();
  return linter.verify(
    code,
    [
      {
        files: ['**/*.js', '**/*.jsx'],
        languageOptions: {
          ecmaVersion: 2022,
          sourceType: 'module',
          parserOptions: { ecmaFeatures: { jsx: true } },
        },
        plugins: { design: designSystemPlugin },
        rules: { [`design/${ruleName}`]: 'error' },
      },
    ],
    { filename },
  );
}

function ruleIds(ruleName, code, filename) {
  return lint(ruleName, code, filename).map((message) => message.messageId);
}

describe('design system lint rules', () => {
  it('registers every documented rule', () => {
    assert.deepEqual(Object.keys(designSystemPlugin.rules).sort(), [
      'consistent-loading-states',
      'consistent-ui-copy',
      'enforce-component-reuse',
      'enforce-design-tokens',
      'enforce-url-state',
      'no-decorative-ui',
      'no-duplicate-copy',
      'no-duplicate-primary-actions',
      'no-generic-actions',
      'no-layout-shift-patterns',
      'no-nested-modals',
      'require-accessible-inputs',
      'require-focus-states',
    ]);
  });

  it('no-decorative-ui rejects gradients, pulses, glows, colored left borders and sparkle icons', () => {
    assert.ok(ruleIds('no-decorative-ui', 'export const x = <div className="bg-gradient-to-r animate-pulse blur-3xl border-l-4 border-red-500" />;').length >= 4);
    assert.deepEqual(ruleIds('no-decorative-ui', "import { Sparkles } from 'lucide-react'; export const x = <Sparkles />;").length, 2);
    assert.deepEqual(ruleIds('no-decorative-ui', 'export const x = <div className="bg-card animate-spin border-l-2 border-line" />;'), []);
  });

  it('enforce-design-tokens rejects arbitrary colors, typography, spacing and prose monospace', () => {
    const messages = lint('enforce-design-tokens', 'export const x = <div className="bg-[#fff] text-[11px] p-[13px] font-mono" />;');
    assert.deepEqual(messages.map((m) => m.messageId).sort(), ['color', 'mono', 'spacing', 'typography']);
    assert.deepEqual(ruleIds('enforce-design-tokens', 'export const x = <code className="font-mono text-xs">id</code>;'), []);
    assert.deepEqual(ruleIds('enforce-design-tokens', 'export const x = <span className="font-mono tabular-nums">1</span>;'), []);
    assert.deepEqual(ruleIds('enforce-design-tokens', 'export const x = <div style={{ color: "#123456" }} />;'), ['inlineColor']);
  });

  it('consistent-ui-copy rejects separators, uppercase labels, zero-padded numbering and terminology drift', () => {
    assert.deepEqual(ruleIds('consistent-ui-copy', "export const label = 'A · B';"), ['separator']);
    assert.deepEqual(ruleIds('consistent-ui-copy', "export const label = 'A | B';"), ['separator']);
    assert.deepEqual(ruleIds('consistent-ui-copy', 'export const x = <p className="uppercase">A</p>;'), ['uppercase']);
    assert.deepEqual(ruleIds('consistent-ui-copy', 'function bandLabel(band) { return String(band).padStart(2, "0"); }'), ['zeroPadding']);
    assert.deepEqual(ruleIds('consistent-ui-copy', 'function formatTime(value) { return String(value).padStart(2, "0"); }'), []);
    assert.deepEqual(ruleIds('consistent-ui-copy', "export const copy = 'Send an e-mail';"), ['terminology']);
    assert.deepEqual(ruleIds('consistent-ui-copy', "export const copy = 'Send an email';"), []);
  });

  it('no-generic-actions rejects standalone generic labels', () => {
    assert.deepEqual(ruleIds('no-generic-actions', 'export const x = <Button>Save</Button>;'), ['generic']);
    assert.deepEqual(ruleIds('no-generic-actions', 'export const x = <Button>Save API key</Button>;'), []);
    assert.deepEqual(ruleIds('no-generic-actions', 'export const x = <p>Send</p>;'), []);
    assert.deepEqual(
      ruleIds('no-generic-actions', "export const copy = { save: 'Save', continue: 'Continue' };", 'app/lib/i18n/locales/en/actions.js'),
      ['generic', 'generic'],
    );
  });

  it('no-duplicate-copy rejects visible copy repeated in one render tree but allows exclusive branches', () => {
    assert.deepEqual(
      ruleIds('no-duplicate-copy', 'export function Card() { return <div><p>{t("same.key")}</p><p>{t("same.key")}</p></div>; }'),
      ['duplicate'],
    );
    assert.deepEqual(
      ruleIds('no-duplicate-copy', 'export function Card({ ok }) { return <div>{ok ? <p>{t("same.key")}</p> : <span>{t("same.key")}</span>}</div>; }'),
      [],
    );
    assert.deepEqual(
      ruleIds('no-duplicate-copy', 'export function Card() { return <div><p className="sr-only">{t("same.key")}</p><p>{t("same.key")}</p></div>; }'),
      [],
    );
    assert.deepEqual(
      ruleIds(
        'no-duplicate-copy',
        `
          export function Card({ x }) {
            if (x === 'a') {
              x === '!a' && <p>{t("same.key")}</p>;
              if (x === 'b') {
                return <p>{t("same.key")}</p>;
              } else {
                return <p>{t("same.key")}</p>;
              }
            }
          }
        `,
      ),
      [],
    );
    assert.deepEqual(
      ruleIds(
        'no-duplicate-copy',
        `
          export function Card({ x }) {
            if (x === 'a') {
              return <div>
                {x === '!a' && <p>{t("same.key")}</p>}
                {x === 'b' ? null : <p>{t("same.key")}</p>}
              </div>;
            }
          }
        `,
      ),
      [],
    );
    assert.deepEqual(
      ruleIds(
        'no-duplicate-copy',
        `
          export function Card({ x }) {
            if (x === 'a') {
              x === '!a' && <p>{t("same.key")}</p>;
              if (x === 'b') {
                return null;
              }
              return <p>{t("same.key")}</p>;
            }
          }
        `,
      ),
      [],
    );
  });

  it('no-nested-modals rejects modal surfaces nested inside modal surfaces', () => {
    assert.deepEqual(ruleIds('no-nested-modals', 'export const x = <ModalShell><DialogContent /></ModalShell>;'), ['nested']);
    assert.deepEqual(ruleIds('no-nested-modals', 'export const x = <ModalShell><p>ok</p></ModalShell>;'), []);
  });

  it('no-duplicate-primary-actions rejects two default buttons in one container', () => {
    assert.deepEqual(ruleIds('no-duplicate-primary-actions', 'export const x = <div><Button /><Button /></div>;'), ['duplicate']);
    assert.deepEqual(ruleIds('no-duplicate-primary-actions', 'export const x = <div><Button /><Button variant="outline" /></div>;'), []);
  });

  it('no-layout-shift-patterns rejects font weight changes between states', () => {
    assert.deepEqual(ruleIds('no-layout-shift-patterns', 'export const x = <div className={active ? "font-semibold" : "font-normal"} />;'), ['shift']);
    assert.deepEqual(ruleIds('no-layout-shift-patterns', 'export const x = <div className={cn("font-medium", active && "font-semibold")} />;'), ['shift']);
    assert.deepEqual(ruleIds('no-layout-shift-patterns', 'export const x = <div className={active ? "font-medium text-primary" : "font-medium text-muted-text"} />;'), []);
  });

  it('enforce-url-state rejects local tab/filter state', () => {
    assert.deepEqual(ruleIds('enforce-url-state', 'export function Table() { const [view, setView] = useState("chart"); return null; }'), ['url']);
    assert.deepEqual(ruleIds('enforce-url-state', 'export function usePostFilters() { const [provider, setProvider] = useState("all"); return provider; }'), ['url']);
    assert.deepEqual(ruleIds('enforce-url-state', 'export function usePostFilters() { const [open, setOpen] = useState(false); return open; }'), []);
    assert.deepEqual(ruleIds('enforce-url-state', 'export function Modal() { const [open, setOpen] = useState(false); return null; }'), []);
  });

  it('consistent-loading-states rejects empty states while loading and nested loading indicators', () => {
    assert.deepEqual(ruleIds('consistent-loading-states', 'export const x = <div>{isLoading ? <EmptyState /> : <List />}</div>;'), ['emptyWhileLoading']);
    assert.deepEqual(ruleIds('consistent-loading-states', 'export const x = <DeferredLoading loading><LoadingCenter /></DeferredLoading>;'), ['nestedLoading']);
    assert.deepEqual(ruleIds('consistent-loading-states', 'export const x = <div>{isLoading ? <LoadingCenter /> : rows.length === 0 ? <EmptyState /> : <List />}</div>;'), []);
  });

  it('require-accessible-inputs enforces names, label associations, semantics and no nesting', () => {
    assert.deepEqual(ruleIds('require-accessible-inputs', 'export const x = <input />;'), ['inputName']);
    assert.deepEqual(ruleIds('require-accessible-inputs', 'export const x = <button><svg /></button>;'), ['interactiveName']);
    assert.deepEqual(ruleIds('require-accessible-inputs', 'export const x = <FieldLabel>Name</FieldLabel>;'), ['labelUnassociated']);
    assert.deepEqual(ruleIds('require-accessible-inputs', 'export const x = <a href="/"><button>Go</button></a>;'), ['nestedInteractive']);
    assert.deepEqual(ruleIds('require-accessible-inputs', 'export const x = <Button asChild={false}><button>Go</button></Button>;'), ['nestedInteractive']);
    assert.deepEqual(ruleIds('require-accessible-inputs', 'export const x = <Button asChild="false"><button>Go</button></Button>;'), ['nestedInteractive']);
    assert.deepEqual(ruleIds('require-accessible-inputs', 'export const x = <Button asChild><button>Go</button></Button>;'), []);
    assert.deepEqual(ruleIds('require-accessible-inputs', 'export const x = <div onClick={() => {}} />;'), ['clickableSemantics']);
    assert.deepEqual(ruleIds('require-accessible-inputs', 'export const x = <><FieldLabel htmlFor="name">Name</FieldLabel><input id="name" /></>;'), []);
    assert.deepEqual(ruleIds('require-accessible-inputs', 'export const x = <input aria-hidden="true" className="hidden" />;'), []);
    assert.deepEqual(ruleIds('require-accessible-inputs', 'export const x = <input aria-hidden={true} className="hidden" />;'), []);
    assert.deepEqual(ruleIds('require-accessible-inputs', 'export const x = <input aria-hidden />;'), []);
    assert.deepEqual(ruleIds('require-accessible-inputs', 'export const x = <input aria-hidden="false" />;'), ['inputName']);
    assert.deepEqual(ruleIds('require-accessible-inputs', 'export const x = <input aria-hidden={false} />;'), ['inputName']);
    assert.deepEqual(ruleIds('require-accessible-inputs', 'export const x = <input aria-hidden="" />;'), ['inputName']);
  });

  it('require-focus-states rejects outline removal without a visible focus replacement', () => {
    assert.deepEqual(ruleIds('require-focus-states', 'export const x = <button className="outline-none">Go</button>;'), ['focus']);
    assert.deepEqual(ruleIds('require-focus-states', 'export const x = <button className="outline-none focus-visible:ring-2">Go</button>;'), []);
    assert.deepEqual(ruleIds('require-focus-states', 'export const x = <button className="focus-visible:outline-2">Go</button>;'), []);
  });

  it('enforce-component-reuse rejects duplicated button, card, input and arbitrary max-width patterns', () => {
    assert.deepEqual(
      ruleIds('enforce-component-reuse', 'export const x = <button className="rounded-lg border border-line bg-card px-4 py-2">Go</button>;'),
      ['button'],
    );
    assert.deepEqual(
      ruleIds('enforce-component-reuse', 'export const x = <div className="rounded-2xl border border-line bg-card" />;'),
      ['card'],
    );
    assert.deepEqual(
      ruleIds('enforce-component-reuse', 'export const x = <input className="w-full rounded-lg border border-line bg-card px-3" />;'),
      ['input'],
    );
    assert.deepEqual(ruleIds('enforce-component-reuse', 'export const x = <div className="max-w-[420px]" />;'), ['maxWidth']);
    assert.deepEqual(ruleIds('enforce-component-reuse', 'export const x = <div className="max-w-md" />;'), []);
  });
});
