import '@cypress/code-coverage/support';
import './commands';

afterEach(function captureCiUiScreenshot() {
  const test = this.currentTest;
  if (!Cypress.env('captureUiScreenshots') || !test || test.state !== 'passed') return;

  const spec = Cypress.spec.name.replace(/\.cy\.ts$/, '');
  const title = test.fullTitle().replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-|-$/g, '').slice(0, 140);
  cy.screenshot(`${spec}--${title || 'test'}`, { capture: 'viewport', overwrite: true });
});
