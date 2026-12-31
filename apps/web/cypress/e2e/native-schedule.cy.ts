import { SEED_ACCOUNTS } from '../support/native-seed/rows';
import type { FakeCall } from '../support/fake-network/types';

interface NativeSeedAnswer {
  scenario: string;
  slotId: string;
  rows: number;
}

interface SeededSlotAnswer {
  id: string;
  status: string;
  slotAt: string;
  dispatchAt: string | null;
  outcomes: Array<{ provider: string; accountId: string; status: string; native: string | null; nextEventAt: string | null }>;
}

interface YoutubeUpdateBody {
  id: string;
  snippet: { title: string; description: string; categoryId: string; tags: string[] };
  status: { privacyStatus: string; publishAt: string };
}

interface FireAnswer {
  status: number;
  outcome: string | null;
}

interface RefusalBody {
  success: boolean;
  code: string;
  error: string;
}

const HOUR_MS = 60 * 60 * 1000;
const NEW_SLOT_LEAD_MS = 5 * HOUR_MS;
const EDIT_TITLE = 'E2E native title after the edit';
const EDIT_DESCRIPTION = 'E2E native description after the edit';
const LONG_WAIT = { timeout: 20_000 };
const DELETE_BUTTON = /Segure para apagar|Hold to delete/;
const FACEBOOK_REFUSAL = 'Scheduled posts cannot be edited';
const FACEBOOK_STILL_LIVE = /still live on Facebook/;
const FACEBOOK_RESYNC = /Cancel on Facebook and schedule again|Cancelar no Facebook e agendar de novo/;
const REFUSAL_ALERT = '[role="alert"]';
const LAPSED_ACCESS_UNTIL = '2020-01-01T00:00:00Z';
const RESTORED_ACCESS_UNTIL = '2999-01-01T00:00:00Z';

function accountOf(index: number): { accountId: string; remoteId: string } {
  const account = SEED_ACCOUNTS[index];
  if (account === undefined) throw new Error(`the native seed has no account at index ${index}`);
  return { accountId: account.accountId, remoteId: account.remoteId };
}

function isoIn(ms: number): string {
  return new Date(Date.now() + ms).toISOString();
}

function seedScenario(scenario: string): Cypress.Chainable<string> {
  return cy.task<NativeSeedAnswer>('native:seed', scenario).then((answer) => answer.slotId);
}

function fakeCalls(): Cypress.Chainable<FakeCall[]> {
  return cy.task<FakeCall[]>('fakeNetwork:calls');
}

function callsOf(calls: FakeCall[], network: string): FakeCall[] {
  return calls.filter((call) => call.network === network);
}

function onlyCallOf(calls: FakeCall[], network: string, method: string): FakeCall {
  const matching = calls.filter((call) => call.network === network && call.method === method);
  if (matching.length !== 1) {
    throw new Error(`expected exactly one ${method} ${network} call, saw ${String(matching.length)}`);
  }
  const [call] = matching;
  if (call === undefined) throw new Error(`no ${method} ${network} call`);
  return call;
}

function patchSlot(slotId: string, body: Record<string, string>): Cypress.Chainable<Cypress.Response<unknown>> {
  return cy.request({ method: 'PATCH', url: `/api/schedule/slots/${slotId}`, body, failOnStatusCode: false });
}

function nativeAccountTestId(provider: string, accountId: string): string {
  return `[data-testid="native-account-${provider}-${accountId}"]`;
}

function nativeResyncTestId(provider: string, accountId: string): string {
  return `[data-testid="native-resync-${provider}-${accountId}"]`;
}

function openPost(slotId: string, alias: string): void {
  cy.intercept('GET', '/api/posts/*').as(alias);
  cy.visit(`/posts/${slotId}`);
  cy.wait(`@${alias}`);
}

function openSection(testId: string): void {
  cy.get(`[data-testid="${testId}"] > summary`).scrollIntoView().click();
}

describe('Native scheduling on the network', () => {
  before(() => {
    if (Cypress.expose('fakeNetworks') !== true) {
      throw new Error(
        'Start the app and Cypress with E2E_FAKE_NETWORKS=1, E2E_FAKE_NETWORKS_PORT=3457 and NODE_ENV=test so the native adapters call the fake network instead of the real one (see apps/web/ENV.md).',
      );
    }
    cy.task('fakeNetwork:start');
  });

  beforeEach(() => {
    cy.loginE2EUser();
  });

  afterEach(() => {
    cy.task('native:access', { until: RESTORED_ACCESS_UNTIL });
  });

  it('sends the new publish time and text to YouTube videos.update', () => {
    seedScenario('edit').then((slotId) => {
      cy.task('fakeNetwork:reset');
      const newSlotAt = isoIn(NEW_SLOT_LEAD_MS);

      patchSlot(slotId, { slotAt: newSlotAt, title: EDIT_TITLE, description: EDIT_DESCRIPTION })
        .its('status')
        .should('eq', 200);

      fakeCalls().then((calls) => {
        expect(callsOf(calls, 'youtube').map((call) => call.method)).to.deep.equal(['GET', 'PUT']);
        const update = onlyCallOf(calls, 'youtube', 'PUT');
        expect(update.path).to.equal('/youtube/v3/videos');
        expect(update.query.part).to.equal('snippet,status');
        expect(update.authorization).to.equal(true);
        const body = update.body as YoutubeUpdateBody;
        expect(body.id).to.equal(accountOf(0).remoteId);
        expect(body.snippet.title).to.equal(EDIT_TITLE);
        expect(body.snippet.description).to.equal(EDIT_DESCRIPTION);
        expect(body.status.publishAt).to.equal(newSlotAt);
        expect(body.status.privacyStatus).to.equal('private');
      });
    });
  });

  it('posts the new publish time and text to the Facebook Graph object', () => {
    seedScenario('edit').then((slotId) => {
      cy.task('fakeNetwork:reset');
      const newSlotAt = isoIn(NEW_SLOT_LEAD_MS);

      patchSlot(slotId, { slotAt: newSlotAt, title: EDIT_TITLE, description: EDIT_DESCRIPTION })
        .its('status')
        .should('eq', 200);

      fakeCalls().then((calls) => {
        const update = onlyCallOf(calls, 'facebook', 'POST');
        expect(update.path.startsWith('/graph/')).to.equal(true);
        expect(update.path.endsWith(`/${accountOf(1).remoteId}`)).to.equal(true);
        expect(update.authorization).to.equal(true);
        expect(update.body).to.deep.equal({
          scheduled_publish_time: String(Math.floor(Date.parse(newSlotAt) / 1000)),
          description: EDIT_DESCRIPTION,
        });
      });
    });
  });

  it('patches the new publish time and text on the Fanvue post', () => {
    seedScenario('edit').then((slotId) => {
      cy.task('fakeNetwork:reset');
      const newSlotAt = isoIn(NEW_SLOT_LEAD_MS);

      patchSlot(slotId, { slotAt: newSlotAt, title: EDIT_TITLE, description: EDIT_DESCRIPTION })
        .its('status')
        .should('eq', 200);

      fakeCalls().then((calls) => {
        const update = onlyCallOf(calls, 'fanvue', 'PATCH');
        expect(update.path).to.equal(`/fanvue/posts/${accountOf(2).remoteId}`);
        expect(update.authorization).to.equal(true);
        expect(update.body).to.deep.equal({
          publishAt: newSlotAt,
          text: `${EDIT_TITLE}\n\n${EDIT_DESCRIPTION}`,
        });
      });
    });
  });

  it('deletes the scheduled item on every network before the post disappears', () => {
    seedScenario('delete').then((slotId) => {
      cy.task('fakeNetwork:reset');
      cy.task('fakeNetwork:failNext', { network: 'facebook', method: 'DELETE', delayMs: 3000 });
      openPost(slotId, 'postDetail');

      openSection('post-native-accounts');
      cy.get(nativeAccountTestId('youtube', accountOf(0).accountId)).scrollIntoView().should('be.visible');
      openSection('post-details');
      cy.contains('button', DELETE_BUTTON).trigger('pointerdown', { button: 0 });

      cy.request(`/api/posts/${slotId}`).its('status').should('eq', 200);

      cy.location('pathname', LONG_WAIT).should('eq', '/posts');
      fakeCalls().then((calls) => {
        expect(callsOf(calls, 'youtube').map((call) => call.method)).to.deep.equal(['GET', 'DELETE']);
        expect(onlyCallOf(calls, 'youtube', 'DELETE').query.id).to.equal(accountOf(0).remoteId);
        expect(onlyCallOf(calls, 'facebook', 'DELETE').path.endsWith(`/${accountOf(1).remoteId}`)).to.equal(true);
        expect(onlyCallOf(calls, 'fanvue', 'DELETE').path).to.equal(`/fanvue/posts/${accountOf(2).remoteId}`);
      });
      cy.request({ url: `/api/posts/${slotId}`, failOnStatusCode: false }).its('status').should('eq', 404);
    });
  });

  it('keeps the post and shows the refusal when a network will not delete the item', () => {
    seedScenario('delete-refused').then((slotId) => {
      cy.task('fakeNetwork:reset');
      cy.task('fakeNetwork:failNext', {
        network: 'facebook',
        method: 'DELETE',
        status: 500,
        message: 'Facebook is down',
      });
      openPost(slotId, 'postDetail');

      openSection('post-details');
      cy.contains('button', DELETE_BUTTON).trigger('pointerdown', { button: 0 });

      cy.contains(REFUSAL_ALERT, FACEBOOK_STILL_LIVE, LONG_WAIT).scrollIntoView().should('be.visible');
      cy.location('pathname').should('eq', `/posts/${slotId}`);
      cy.request(`/api/posts/${slotId}`).its('status').should('eq', 200);
      fakeCalls().then((calls) => {
        expect(onlyCallOf(calls, 'facebook', 'DELETE').faulted).to.equal(true);
      });
    });
  });

  it('marks the account out of sync and resyncs it when the network refuses the edit', () => {
    seedScenario('out-of-sync').then((slotId) => {
      cy.task('fakeNetwork:reset');
      cy.task('fakeNetwork:failNext', {
        network: 'facebook',
        method: 'POST',
        status: 400,
        message: FACEBOOK_REFUSAL,
      });

      patchSlot(slotId, { slotAt: isoIn(NEW_SLOT_LEAD_MS), description: EDIT_DESCRIPTION })
        .its('status')
        .should('eq', 200);
      fakeCalls().then((calls) => {
        expect(onlyCallOf(calls, 'facebook', 'POST').faulted).to.equal(true);
      });

      openPost(slotId, 'postDetail');
      cy.get(nativeAccountTestId('facebook', accountOf(1).accountId))
        .scrollIntoView()
        .should('contain.text', FACEBOOK_REFUSAL);
      cy.get(nativeAccountTestId('youtube', accountOf(0).accountId)).scrollIntoView().should('be.visible');

      cy.task('fakeNetwork:reset');
      cy.intercept('GET', '/api/posts/*').as('postDetailAfterResync');
      cy.get(nativeResyncTestId('facebook', accountOf(1).accountId))
        .scrollIntoView()
        .should('be.visible')
        .invoke('text')
        .should('match', FACEBOOK_RESYNC);
      cy.get(nativeResyncTestId('facebook', accountOf(1).accountId)).click();
      cy.wait('@postDetailAfterResync');

      cy.get(nativeResyncTestId('facebook', accountOf(1).accountId)).should('not.exist');
      fakeCalls().then((calls) => {
        expect(onlyCallOf(calls, 'facebook', 'DELETE').path.endsWith(`/${accountOf(1).remoteId}`)).to.equal(true);
      });
      cy.task<SeededSlotAnswer>('native:slot', slotId).then((slot) => {
        const facebook = slot.outcomes.find((outcome) => outcome.provider === 'facebook');
        expect(facebook?.status).to.equal('pending');
        cy.wrap(facebook?.native).should('be.null');
        return cy.wrap(facebook?.nextEventAt).should('not.be.null');
      });
    });
  });

  it('deletes every scheduled item and expires the post when the access lapsed', () => {
    seedScenario('access-lapse').then((slotId) => {
      cy.task('fakeNetwork:reset');
      cy.task('native:access', { until: LAPSED_ACCESS_UNTIL });

      cy.task<FireAnswer>('native:fire', slotId).then((answer) => {
        expect(answer).to.deep.equal({ status: 200, outcome: 'access_lapsed' });
      });

      fakeCalls().then((calls) => {
        expect(onlyCallOf(calls, 'youtube', 'DELETE').query.id).to.equal(accountOf(0).remoteId);
        expect(onlyCallOf(calls, 'facebook', 'DELETE').path.endsWith(`/${accountOf(1).remoteId}`)).to.equal(true);
        expect(onlyCallOf(calls, 'fanvue', 'DELETE').path).to.equal(`/fanvue/posts/${accountOf(2).remoteId}`);
      });

      cy.task<SeededSlotAnswer>('native:slot', slotId).then((slot) => {
        expect(slot.status).to.equal('expired');
        expect(slot.outcomes.map((outcome) => outcome.status)).to.deep.equal(['failed', 'failed', 'failed']);
        expect(slot.outcomes.map((outcome) => outcome.native)).to.deep.equal(['youtube', 'facebook', 'fanvue']);
        return cy.wrap(slot.dispatchAt).should('be.null');
      });
    });
  });

  it('keeps the publish time of the account the alarm publishes after the native upload', () => {
    seedScenario('mixed').then((slotId) => {
      cy.task<SeededSlotAnswer>('native:slot', slotId).then((slot) => {
        expect(Date.parse(String(slot.dispatchAt))).to.equal(Date.parse(slot.slotAt));
        expect(slot.outcomes.map((outcome) => outcome.provider)).to.deep.equal(['youtube', 'instagram']);
        expect(slot.outcomes[0]?.native).to.equal('youtube');
        expect(slot.outcomes[1]?.status).to.equal('scheduled_pending');
        cy.wrap(slot.outcomes[1]?.native).should('be.null');
        cy.wrap(slot.outcomes[1]?.nextEventAt).should('be.null');
        return cy.wrap(slot.dispatchAt).should('not.be.null');
      });
    });
  });

  it('refuses an edit inside the freeze window without calling the network', () => {
    seedScenario('freeze').then((slotId) => {
      cy.task('fakeNetwork:reset');

      patchSlot(slotId, { title: 'E2E title inside the freeze window' }).then((response) => {
        expect(response.status).to.equal(409);
        const body = response.body as RefusalBody;
        expect(body).to.deep.include({ success: false, code: 'NATIVE_FROZEN' });
        expect(body.error).to.match(/can no longer be changed/);
      });

      fakeCalls().then((calls) => {
        expect(calls).to.deep.equal([]);
      });
    });
  });
});
