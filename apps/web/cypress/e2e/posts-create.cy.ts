import { freezeWindowDate, screenshotFrozenNowMs } from '../capture-mode';

const NEW_POST_SCHEDULE_ID = 'sched-e2e-new';

function frozenNow(): Date {
  return new Date(screenshotFrozenNowMs);
}

function visitPosts() {
  cy.visit('/posts', {
    onBeforeLoad(win) {
      freezeWindowDate(win, screenshotFrozenNowMs);
      win.localStorage.setItem('post-engineer-onboarding-wizard-seen', '1');
    },
  });
}

function day15FullDate(): string {
  const target = frozenNow();
  target.setDate(15);
  return fullDate(target);
}

function fullDate(date: Date): string {
  return new Intl.DateTimeFormat('pt-BR', { weekday: 'long', month: 'long', day: 'numeric' }).format(date);
}

function day15ShortDate(): string {
  const target = frozenNow();
  target.setDate(15);
  return shortDate(target);
}

function shortDate(date: Date): string {
  return new Intl.DateTimeFormat('pt-BR', { weekday: 'short', day: 'numeric', month: 'short' }).format(date);
}

function monthLong(date: Date): string {
  return new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric' }).format(date);
}

function personasPayload() {
  return {
    authenticated: true,
    personas: [
      {
        id: 'persona-e2e-1',
        name: 'E2E Persona',
        niche: 'e2e',
        avatarUrl: null,
        photoUrl: null,
      },
    ],
  };
}

function postAccountsPayload() {
  return {
    authenticated: true,
    accounts: [
      {
        provider: 'youtube',
        recordId: 'rec-yt-1',
        channelId: 'ch-e2e-1',
        channelName: 'E2E Channel',
        email: 'e2e@example.com',
        thumbnail: null,
        connectedAt: screenshotFrozenNowMs,
        lastUsed: screenshotFrozenNowMs,
      },
    ],
  };
}

describe('Posts calendar', () => {
  beforeEach(() => {
    cy.loginE2EUser();

    cy.intercept('GET', '/api/persona/list', personasPayload()).as('personas');
    cy.intercept('GET', '/api/account', postAccountsPayload()).as('accounts');
    cy.intercept('GET', '/api/schedule', {
      success: true,
      schedules: [
        {
          id: NEW_POST_SCHEDULE_ID,
          persona_id: 'persona-e2e-1',
          providers: ['youtube'],
          youtube_account_ids: ['ch-e2e-1'],
          instagram_account_ids: [],
          linkedin_account_ids: [],
          bluesky_account_ids: [],
          days_of_week: [],
          start_hour: null,
          end_hour: null,
          posts_per_day: 1,
          timezone: 'Europe/Lisbon',
          active: true,
        },
      ],
    }).as('schedules');
    const slotAt = frozenNow();
    slotAt.setHours(12, 0, 0, 0);
    const readySlot = {
      id: 'slot-e2e-gen',
      schedule_id: NEW_POST_SCHEDULE_ID,
      slot_at: slotAt.toISOString(),
      status: 'ready',
      title: 'E2E scheduled topic',
    };
    cy.intercept('GET', '/api/schedule/status*', {
      success: true,
      upcoming: [readySlot],
      recent: [],
      slots: [readySlot],
    }).as('status');
  });

  it('links New post to the web composer, with no onboard card or dialog', () => {
    visitPosts();
    cy.get('[data-testid=mcp-onboard-card]').should('not.exist');
    cy.get('[role=dialog]').should('not.exist');
    cy.get('[data-testid=new-post-button]').should('have.attr', 'href', '/posts/new');
  });

  it('drives the calendar: pick a day, change month, go to today', () => {
    visitPosts();
    cy.get('[data-calendar-card]').find(`button[aria-label^="${day15FullDate()}"]`).click();
    cy.get('[role=dialog]').contains(`Publicações de ${day15ShortDate()}`).should('be.visible');
    cy.get('button[aria-label="Fechar publicações do dia"]').click();
    cy.get('[role=dialog]').should('not.exist');
    const nextMonth = frozenNow();
    nextMonth.setDate(1);
    nextMonth.setMonth(nextMonth.getMonth() + 1);
    cy.get('[data-calendar-card]').find('button[aria-label="Próximo mês"]').click();
    cy.contains(`Nenhuma publicação em ${monthLong(nextMonth)}`).scrollIntoView().should('be.visible');
    cy.get('[data-calendar-card]').contains('Ir para hoje').click();
    cy.get('[role=dialog]').should('not.exist');
    cy.get('[data-calendar-card]').find(`button[aria-label^="${fullDate(frozenNow())}"]`).click();
    cy.get('[role=dialog]').contains(`Publicações de ${shortDate(frozenNow())}`).should('be.visible');
    cy.get('[role=dialog]').contains('E2E scheduled topic').should('be.visible');
    cy.get('[role=dialog]').contains('12:00').should('be.visible');
  });

  it('scrolls the day panel into view when picking a day on a narrow screen', () => {
    cy.viewport(390, 844);
    visitPosts();
    cy.get('[data-calendar-card]').find(`button[aria-label^="${day15FullDate()}"]`).click();
    cy.contains(`Publicações de ${day15ShortDate()}`).should('be.visible');
    cy.get('[role=dialog]').should('not.exist');
  });
});

export {};

