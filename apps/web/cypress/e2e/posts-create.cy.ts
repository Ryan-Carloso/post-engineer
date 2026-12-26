import { freezeWindowDate, screenshotFrozenNowMs } from '../capture-mode';

const NEW_POST_SCHEDULE_ID = 'sched-e2e-new';

function frozenNow(): Date {
  return new Date(screenshotFrozenNowMs);
}

function visitPosts() {
  cy.visit('/posts?view=month', {
    onBeforeLoad(win) {
      freezeWindowDate(win, screenshotFrozenNowMs);
    },
  });
}

function dayFromNow(days: number): Date {
  const target = frozenNow();
  target.setDate(target.getDate() + days);
  return target;
}

function fullDate(date: Date): string {
  return new Intl.DateTimeFormat('pt-BR', { weekday: 'long', month: 'long', day: 'numeric' }).format(date);
}

function monthLong(date: Date): string {
  const label = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric' }).format(date);
  return label.charAt(0).toUpperCase() + label.slice(1);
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
    cy.intercept('GET', '/api/schedule/status*', (req) => {
      const { from, to } = req.query;
      const inRange = readySlot.slot_at >= String(from) && readySlot.slot_at < String(to);
      req.reply({ success: true, upcoming: [readySlot], recent: [], slots: inRange ? [readySlot] : [], hasAnyPost: true });
    }).as('status');
  });

  it('links New post to the web composer, with no onboard card or dialog', () => {
    visitPosts();
    cy.get('[data-testid=mcp-onboard-card]').should('not.exist');
    cy.get('[role=dialog]').should('not.exist');
    cy.get('[data-testid=nav-new-post]').should('have.attr', 'href', '/posts/new');
  });

  it('drives the calendar: change month, go to today, open seven days from a day', () => {
    cy.viewport(1440, 900);
    visitPosts();
    const nextMonth = frozenNow();
    nextMonth.setDate(1);
    nextMonth.setMonth(nextMonth.getMonth() + 1);
    cy.get('[data-calendar-card]').find('button[aria-label="Próximo mês"]').click();
    cy.contains(`Nenhuma publicação em ${monthLong(nextMonth)}`).scrollIntoView().should('be.visible');
    cy.get('[data-calendar-card]').contains('Ir para hoje').click();
    cy.get('[data-calendar-card]').find(`button[aria-label^="${fullDate(frozenNow())}"]`).should('contain', '1').click();
    cy.get('[data-testid=week-day]').should('have.length', 7);
    cy.get('[data-testid=week-post]').should('contain', 'E2E scheduled topic').and('contain', '12:00');
    cy.get('[data-calendar-card]').find('button[aria-label="Próximos 7 dias"]').click();
    cy.contains('Nenhum post nestes 7 dias.').should('be.visible');
    cy.get('[data-calendar-card]').contains('Ir para hoje').click();
    cy.get('[data-testid=week-post]').should('contain', 'E2E scheduled topic');
  });

  it('picks a day from the strip on a narrow screen', () => {
    cy.viewport(390, 844);
    cy.visit('/posts', {
      onBeforeLoad(win) {
        freezeWindowDate(win, screenshotFrozenNowMs);
      },
    });
    cy.get('[data-testid=week-day]').should('have.length', 1);
    cy.get('[data-testid=week-post]').should('contain', 'E2E scheduled topic');
    cy.get('[data-calendar-card]').find(`button[aria-label^="${fullDate(dayFromNow(1))}"]`).click();
    cy.get('[data-testid=week-day]').should('have.length', 1);
    cy.get('[data-testid=week-post]').should('not.exist');
  });
});

export {};
