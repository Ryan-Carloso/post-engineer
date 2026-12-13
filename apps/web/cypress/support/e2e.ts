import '@cypress/code-coverage/support';
import './commands';
import { captureSettleTimeoutMs, determinismCss, loadingIndicatorSelector, normalizeScrollForScreenshot, sidebarFooterSettled } from '../capture-mode';

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function settleForScreenshot(win: Window): Promise<void> {
  const style = win.document.createElement('style');
  style.textContent = determinismCss;
  win.document.head.appendChild(style);
  normalizeScrollForScreenshot(win);
  const deadline = Date.now() + captureSettleTimeoutMs;
  await Promise.race([win.document.fonts.ready, delay(1000)]);
  while ((win.document.querySelector(loadingIndicatorSelector) !== null || !sidebarFooterSettled(win)) && Date.now() < deadline) {
    await delay(100);
  }
  normalizeScrollForScreenshot(win);
  await new Promise<void>((resolve) => win.requestAnimationFrame(() => win.requestAnimationFrame(() => resolve())));
  normalizeScrollForScreenshot(win);
}

afterEach(function captureCiUiScreenshot() {
  const test = this.currentTest;
  if (!Cypress.expose('captureUiScreenshots') || !test || test.state !== 'passed') return;

  const spec = Cypress.spec.name.replace(/\.cy\.ts$/, '');
  const title = test.fullTitle().replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-|-$/g, '').slice(0, 140);
  cy.window({ log: false }).then({ timeout: captureSettleTimeoutMs + 2000 }, settleForScreenshot);
  cy.screenshot(`${spec}--${title || 'test'}`, { capture: 'viewport', overwrite: true });
});
